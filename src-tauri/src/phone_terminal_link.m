#import <UIKit/UIKit.h>
#import <QuickLook/QuickLook.h>
#import <WebKit/WebKit.h>
#import "inspector_routing.h"

extern NSURL *MoomuxPreviewCopy(NSString *, NSData *, NSURL *);

@interface MoomuxTerminalPreview : QLPreviewController <QLPreviewControllerDataSource>
@property(nonatomic, strong) NSURL *file;
@property(nonatomic, weak) WKWebView *terminalWebView;
@end

@interface MoomuxInteractiveHTML : UIViewController <WKNavigationDelegate, UIAdaptivePresentationControllerDelegate>
@property(nonatomic, strong) WKWebView *page;
@property(nonatomic, weak) WKWebView *terminalWebView;
@property(nonatomic, copy) NSString *html;
@property(nonatomic) BOOL loadingDocument;
@end

@implementation MoomuxInteractiveHTML
- (void)viewDidLoad {
    [super viewDidLoad];
    self.navigationItem.rightBarButtonItem = [[UIBarButtonItem alloc]
        initWithBarButtonSystemItem:UIBarButtonSystemItemDone target:self action:@selector(done)];
    UIKeyCommand *escape = [UIKeyCommand keyCommandWithInput:UIKeyInputEscape modifierFlags:0 action:@selector(done)];
    escape.wantsPriorityOverSystemBehavior = YES;
    [self addKeyCommand:escape];
    WKWebViewConfiguration *config = [WKWebViewConfiguration new];
    config.websiteDataStore = WKWebsiteDataStore.nonPersistentDataStore;
    self.page = [[WKWebView alloc] initWithFrame:CGRectZero configuration:config];
    self.page.navigationDelegate = self;
    self.view = self.page;
    // Leave the page empty unless network blocking is active. This WebView
    // has its own content controller with no app message handlers.
    NSString *rules = @"[{\"trigger\":{\"url-filter\":\".*\"},\"action\":{\"type\":\"block\"}},"
        "{\"trigger\":{\"url-filter\":\"^data:\"},\"action\":{\"type\":\"ignore-previous-rules\"}},"
        "{\"trigger\":{\"url-filter\":\"^about:blank$\"},\"action\":{\"type\":\"ignore-previous-rules\"}}]";
    __weak MoomuxInteractiveHTML *weakSelf = self;
    [WKContentRuleListStore.defaultStore compileContentRuleListForIdentifier:@"terminal-preview-offline"
        encodedContentRuleList:rules completionHandler:^(WKContentRuleList *list, NSError *error) {
        dispatch_async(dispatch_get_main_queue(), ^{
            MoomuxInteractiveHTML *preview = weakSelf;
            if (!preview) return;
            if (!list || error) {
                NSLog(@"Could not compile the HTML preview rules: %@", error);
                UILabel *label = [UILabel new];
                label.text = @"Unable to start the offline preview.";
                label.textAlignment = NSTextAlignmentCenter;
                preview.view = label;
                return;
            }
            [preview.page.configuration.userContentController addContentRuleList:list];
            preview.loadingDocument = YES;
            [preview.page loadHTMLString:preview.html baseURL:nil];
            preview.html = nil;
        });
    }];
}
- (void)restoreTerminalFocus {
    WKWebView *web = self.terminalWebView;
    self.terminalWebView = nil;
    [web evaluateJavaScript:@"window.dispatchEvent(new Event('moomux-preview-done'))" completionHandler:nil];
}
- (void)done {
    [self dismissViewControllerAnimated:YES completion:^{ [self restoreTerminalFocus]; }];
}
- (void)presentationControllerDidDismiss:(UIPresentationController *)presentationController {
    [self restoreTerminalFocus];
}
- (void)webView:(WKWebView *)page decidePolicyForNavigationAction:(WKNavigationAction *)action
 decisionHandler:(void (^)(WKNavigationActionPolicy))decision {
    BOOL initial = self.loadingDocument && action.targetFrame.isMainFrame &&
        [action.request.URL.absoluteString isEqualToString:@"about:blank"];
    if (initial) self.loadingDocument = NO;
    decision(initial ? WKNavigationActionPolicyAllow : WKNavigationActionPolicyCancel);
}
@end

bool moomux_phone_html(void *controller, void *webview, const char *name, const char *html) {
    UIViewController *parent = (__bridge UIViewController *)controller;
    if (!parent.view.window || parent.presentedViewController) return false;
    MoomuxInteractiveHTML *preview = [MoomuxInteractiveHTML new];
    preview.terminalWebView = (__bridge WKWebView *)webview;
    preview.title = [NSString stringWithUTF8String:name];
    preview.html = [NSString stringWithUTF8String:html];
    if (!preview.html) return false;
    UINavigationController *navigation = [[UINavigationController alloc] initWithRootViewController:preview];
    navigation.presentationController.delegate = preview;
    [parent presentViewController:navigation animated:YES completion:nil];
    return true;
}
@implementation MoomuxTerminalPreview
- (NSInteger)numberOfPreviewItemsInPreviewController:(QLPreviewController *)controller { return 1; }
- (id<QLPreviewItem>)previewController:(QLPreviewController *)controller previewItemAtIndex:(NSInteger)index { return self.file; }
// Presenting took the keyboard from the terminal while its textarea stayed
// focused in the DOM, so a later tap could not raise the keyboard again.
- (void)viewDidDisappear:(BOOL)animated {
    [super viewDidDisappear:animated];
    if (!self.isBeingDismissed) return;
    [self.terminalWebView evaluateJavaScript:@"window.dispatchEvent(new Event('moomux-preview-done'))"
                           completionHandler:nil];
}
- (void)dealloc {
    if (_file) [NSFileManager.defaultManager removeItemAtURL:_file.URLByDeletingLastPathComponent error:nil];
}
@end

static BOOL installed(NSURL *target) {
    // The action is hidden without a handler. Attempting an open to discover
    // availability would switch apps just by displaying the session menu.
#pragma clang diagnostic push
#pragma clang diagnostic ignored "-Wdeprecated-declarations"
    return target && [UIApplication.sharedApplication canOpenURL:target];
#pragma clang diagnostic pop
}

bool moomux_phone_can_merge(const char *url) {
    NSURL *target = MoomuxMergeRightURL([NSURL URLWithString:[NSString stringWithUTF8String:url]]);
    return installed(target);
}

bool moomux_phone_link(void *controller, void *webview, const char *nameOrURL, const char *base64, bool mergeRight) {
    UIViewController *parent = (__bridge UIViewController *)controller;
    NSString *text = [NSString stringWithUTF8String:nameOrURL];
    if (!parent.view.window || parent.presentedViewController || !text) return false;
    if (!base64) {
        NSURL *url = [NSURL URLWithString:text];
        UIApplication *app = UIApplication.sharedApplication;
        return MoomuxOpenPhoneWebLink(url, mergeRight,
            ^BOOL(NSURL *target) { return installed(target); },
            ^(NSURL *target, void (^finished)(BOOL)) {
                [app openURL:target options:@{} completionHandler:finished];
            });
    }
    NSData *bytes = [[NSData alloc] initWithBase64EncodedString:[NSString stringWithUTF8String:base64] options:0];
    MoomuxTerminalPreview *preview = [MoomuxTerminalPreview new];
    preview.file = MoomuxPreviewCopy(text, bytes, NSFileManager.defaultManager.temporaryDirectory);
    if (!preview.file || ![QLPreviewController canPreviewItem:preview.file]) return false;
    preview.dataSource = preview;
    preview.terminalWebView = (__bridge WKWebView *)webview;
    [parent presentViewController:preview animated:YES completion:nil];
    return true;
}
