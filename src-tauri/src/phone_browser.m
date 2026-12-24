#import <UIKit/UIKit.h>
#import "browser_stores.h"

@interface MoomuxPhoneBrowser : UIViewController <UITextFieldDelegate, WKNavigationDelegate, UIAdaptivePresentationControllerDelegate>
@property(nonatomic, strong) WKWebView *page;
@property(nonatomic, strong) UITextField *address;
@property(nonatomic, strong) UILabel *message;
@property(nonatomic, strong) UIButton *external;
@property(nonatomic, strong) NSURL *externalURL;
@property(nonatomic, copy) NSString *lastKey;
@property(nonatomic, copy) NSString *initial;
@property(nonatomic, copy) NSString *hostname;
@property(nonatomic, strong) WKNavigation *loading;
@property(nonatomic, weak) WKWebView *terminalWebView;
@property(nonatomic, copy) NSString *terminalInstance;
@end

@implementation MoomuxPhoneBrowser
- (void)viewDidLoad {
    [super viewDidLoad];
    self.view.backgroundColor = UIColor.systemBackgroundColor;
    self.title = @"Browser";
    self.navigationItem.rightBarButtonItem = [[UIBarButtonItem alloc]
        initWithBarButtonSystemItem:UIBarButtonSystemItemDone target:self action:@selector(done)];
    self.page.navigationDelegate = self;
    [self.page addObserver:self forKeyPath:@"title" options:0 context:NULL];
    [self.page addObserver:self forKeyPath:@"URL" options:0 context:NULL];
    self.page.allowsBackForwardNavigationGestures = YES;
    self.address = [UITextField new];
    self.address.placeholder = @"localhost:3000/app";
    self.address.accessibilityLabel = @"Server address";
    self.address.keyboardType = UIKeyboardTypeURL;
    self.address.autocorrectionType = UITextAutocorrectionTypeNo;
    self.address.autocapitalizationType = UITextAutocapitalizationTypeNone;
    self.address.returnKeyType = UIReturnKeyGo;
    self.address.borderStyle = UITextBorderStyleRoundedRect;
    self.address.delegate = self;
    UIButton *reload = [UIButton buttonWithType:UIButtonTypeSystem];
    [reload setImage:[UIImage systemImageNamed:@"arrow.clockwise"] forState:UIControlStateNormal];
    reload.accessibilityLabel = @"Reload";
    [reload addTarget:self action:@selector(reloadPage) forControlEvents:UIControlEventTouchUpInside];
    self.external = [UIButton buttonWithType:UIButtonTypeSystem];
    [self.external setImage:[UIImage systemImageNamed:@"arrow.up.right.square"] forState:UIControlStateNormal];
    self.external.accessibilityLabel = @"Open in Default Browser";
    self.external.enabled = NO;
    [self.external addTarget:self action:@selector(openExternally) forControlEvents:UIControlEventTouchUpInside];
    UIStackView *bar = [[UIStackView alloc] initWithArrangedSubviews:@[self.address, reload, self.external]];
    bar.spacing = 8;
    bar.layoutMarginsRelativeArrangement = YES;
    bar.directionalLayoutMargins = NSDirectionalEdgeInsetsMake(8, 12, 8, 12);
    self.message = [UILabel new];
    self.message.numberOfLines = 0;
    self.message.textAlignment = NSTextAlignmentCenter;
    self.message.textColor = UIColor.secondaryLabelColor;
    self.message.text = [NSString stringWithFormat:@"Open a dev server\nAddresses resolve on %@.", self.hostname];
    UIStackView *stack = [[UIStackView alloc] initWithArrangedSubviews:@[self.page, self.message, bar]];
    stack.axis = UILayoutConstraintAxisVertical;
    stack.translatesAutoresizingMaskIntoConstraints = NO;
    [self.view addSubview:stack];
    UILayoutGuide *safe = self.view.safeAreaLayoutGuide;
    [NSLayoutConstraint activateConstraints:@[
        [stack.leadingAnchor constraintEqualToAnchor:safe.leadingAnchor],
        [stack.trailingAnchor constraintEqualToAnchor:safe.trailingAnchor],
        [stack.topAnchor constraintEqualToAnchor:safe.topAnchor],
        [stack.bottomAnchor constraintEqualToAnchor:self.view.keyboardLayoutGuide.topAnchor],
        [reload.widthAnchor constraintGreaterThanOrEqualToConstant:44],
        [self.external.widthAnchor constraintGreaterThanOrEqualToConstant:44],
        [bar.heightAnchor constraintGreaterThanOrEqualToConstant:52],
    ]];
    self.address.text = self.initial;
    if (self.initial.length) [self loadAddress];
}
- (void)restoreTerminalFocus {
    WKWebView *terminal = self.terminalWebView;
    NSString *instance = self.terminalInstance;
    if (!terminal || !instance) return;
    self.terminalInstance = nil;
    [terminal callAsyncJavaScript:
        @"window.dispatchEvent(new CustomEvent('moomux-browser-done', {detail: instance}));"
        arguments:@{@"instance": instance} inFrame:nil inContentWorld:WKContentWorld.pageWorld
        completionHandler:nil];
}
- (void)done {
    [self dismissViewControllerAnimated:YES completion:^{ [self restoreTerminalFocus]; }];
}
- (void)presentationControllerDidDismiss:(UIPresentationController *)presentationController {
    [self restoreTerminalFocus];
}
- (void)viewDidDisappear:(BOOL)animated {
    [super viewDidDisappear:animated];
    if (self.navigationController.isBeingDismissed || !self.view.window) [self.page stopLoading];
}
- (void)loadAddress {
    NSString *text = [self.address.text stringByTrimmingCharactersInSet:NSCharacterSet.whitespaceAndNewlineCharacterSet];
    BOOL schemed = [text rangeOfString:@"^[A-Za-z][A-Za-z0-9+.-]*://" options:NSRegularExpressionSearch].location != NSNotFound;
    NSURL *url = [NSURL URLWithString:schemed ? text : [@"http://" stringByAppendingString:text]];
    if (!MoomuxWebURL(url)) {
        self.externalURL = nil;
        self.external.enabled = NO;
        self.message.text = @"Enter an HTTP or HTTPS address.";
        self.message.hidden = NO;
        return;
    }
    self.externalURL = url;
    self.external.enabled = YES;
    self.message.hidden = YES;
    self.loading = [self.page loadRequest:[NSURLRequest requestWithURL:url]];
}
- (void)reloadPage {
    if (!self.page.URL || !self.message.hidden) { [self loadAddress]; return; }
    self.loading = [self.page reload];
}
- (void)openExternally {
    NSURL *url = self.externalURL;
    if (MoomuxWebURL(url)) [UIApplication.sharedApplication openURL:url options:@{} completionHandler:nil];
}
- (BOOL)textFieldShouldReturn:(UITextField *)field {
    [field resignFirstResponder];
    [self loadAddress];
    return YES;
}
- (void)webView:(WKWebView *)page decidePolicyForNavigationAction:(WKNavigationAction *)action
 decisionHandler:(void (^)(WKNavigationActionPolicy))decision {
    BOOL allowed = MoomuxWebURL(action.request.URL);
    if (allowed && (!action.targetFrame || action.targetFrame.isMainFrame)) {
        self.externalURL = action.request.URL;
        self.external.enabled = YES;
    }
    if (allowed && !action.targetFrame) {
        decision(WKNavigationActionPolicyCancel);
        self.loading = [page loadRequest:action.request];
        return;
    }
    decision(allowed ? WKNavigationActionPolicyAllow : WKNavigationActionPolicyCancel);
}
- (void)webView:(WKWebView *)page didStartProvisionalNavigation:(WKNavigation *)navigation {
    self.loading = navigation;
    self.message.hidden = YES;
}
- (void)rememberURL:(WKWebView *)page {
    if (!MoomuxWebURL(page.URL)) return;
    self.externalURL = page.URL;
    self.external.enabled = YES;
    if (!self.lastKey) return;
    [NSUserDefaults.standardUserDefaults setObject:page.URL.absoluteString forKey:self.lastKey];
    if (!self.address.isEditing) self.address.text = page.URL.absoluteString;
}
- (void)webView:(WKWebView *)page didCommitNavigation:(WKNavigation *)navigation {
    [self rememberURL:page];
}
- (void)observeValueForKeyPath:(NSString *)key ofObject:(id)object change:(NSDictionary *)change context:(void *)context {
    if ([key isEqual:@"title"]) self.title = self.page.title.length ? self.page.title : @"Browser";
    else if ([key isEqual:@"URL"] && !self.page.loading && self.message.hidden) [self rememberURL:self.page];
}
- (void)dealloc {
    if (self.isViewLoaded) {
        [_page removeObserver:self forKeyPath:@"title"];
        [_page removeObserver:self forKeyPath:@"URL"];
    }
}
- (void)webView:(WKWebView *)page didFailNavigation:(WKNavigation *)navigation withError:(NSError *)error {
    if (navigation != self.loading || ([error.domain isEqual:NSURLErrorDomain] && error.code == NSURLErrorCancelled)) return;
    self.message.text = [NSString stringWithFormat:@"Couldn't open page: %@\nCheck the server and the browser proxy on %@.",
                         error.localizedDescription, self.hostname];
    self.message.hidden = NO;
}
- (void)webView:(WKWebView *)page didFailProvisionalNavigation:(WKNavigation *)navigation withError:(NSError *)error {
    [self webView:page didFailNavigation:navigation withError:error];
}
@end

static __weak MoomuxPhoneBrowser *presentedBrowser;

void MoomuxBrowserEnded(NSString *lastKey) {
    if (![presentedBrowser.lastKey isEqual:lastKey]) return;
    presentedBrowser.lastKey = nil;
    presentedBrowser.terminalInstance = nil;
    presentedBrowser.page.navigationDelegate = nil;
    [presentedBrowser.page stopLoading];
    [presentedBrowser dismissViewControllerAnimated:YES completion:nil];
}

bool moomux_phone_browser(void *controller, void *webview, const char *instance,
                          const char *hostname, const char *owner, const char *url) {
    UIViewController *parent = (__bridge UIViewController *)controller;
    if (!parent.view.window || parent.presentedViewController) return false;
    NSString *lastKey;
    WKWebsiteDataStore *store = MoomuxBrowserDataStore(@(owner), @(hostname), &lastKey);
    if (!store) return false;
    // Fresh configuration: remote content has no Tauri message handlers.
    WKWebViewConfiguration *config = [WKWebViewConfiguration new];
    config.websiteDataStore = store;
    MoomuxPhoneBrowser *browser = [MoomuxPhoneBrowser new];
    presentedBrowser = browser;
    browser.terminalWebView = (__bridge WKWebView *)webview;
    browser.terminalInstance = @(instance);
    browser.hostname = @(hostname);
    browser.lastKey = lastKey;
    browser.initial = url ? @(url) : [NSUserDefaults.standardUserDefaults stringForKey:lastKey];
    browser.page = [[WKWebView alloc] initWithFrame:CGRectZero configuration:config];
    UINavigationController *sheet = [[UINavigationController alloc] initWithRootViewController:browser];
    sheet.presentationController.delegate = browser;
    sheet.sheetPresentationController.prefersGrabberVisible = YES;
    [parent presentViewController:sheet animated:YES completion:nil];
    return true;
}

// Opens an http(s) link in the system browser, outside the app (Swift `Link`).
void moomux_open_external_url(const char *url) {
    NSURL *target = [NSURL URLWithString:@(url)];
    if (target && MoomuxWebURL(target)) [UIApplication.sharedApplication openURL:target options:@{} completionHandler:nil];
}
