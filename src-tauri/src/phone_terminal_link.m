#import <UIKit/UIKit.h>
#import <QuickLook/QuickLook.h>
#import <WebKit/WebKit.h>
#import "inspector_routing.h"

extern NSURL *MoomuxPreviewCopy(NSString *, NSData *, NSURL *);

@interface MoomuxTerminalPreview : QLPreviewController <QLPreviewControllerDataSource>
@property(nonatomic, strong) NSURL *file;
@property(nonatomic, weak) WKWebView *terminalWebView;
@end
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
