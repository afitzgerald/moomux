#import <Network/Network.h>
#import <UIKit/UIKit.h>
#import <WebKit/WebKit.h>

static BOOL webURL(NSURL *url) {
    NSString *scheme = url.scheme.lowercaseString;
    return url.host.length && ([scheme isEqual:@"http"] || [scheme isEqual:@"https"]);
}

@interface MoomuxPhoneBrowser : UIViewController <UITextFieldDelegate, WKNavigationDelegate, UIAdaptivePresentationControllerDelegate>
@property(nonatomic, strong) WKWebView *page;
@property(nonatomic, strong) UITextField *address;
@property(nonatomic, strong) UILabel *message;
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
    UIStackView *bar = [[UIStackView alloc] initWithArrangedSubviews:@[self.address, reload]];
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
    if (!webURL(url)) {
        self.message.text = @"Enter an HTTP or HTTPS address.";
        self.message.hidden = NO;
        return;
    }
    self.message.hidden = YES;
    self.loading = [self.page loadRequest:[NSURLRequest requestWithURL:url]];
}
- (void)reloadPage {
    if (!self.page.URL || !self.message.hidden) { [self loadAddress]; return; }
    self.loading = [self.page reload];
}
- (BOOL)textFieldShouldReturn:(UITextField *)field {
    [field resignFirstResponder];
    [self loadAddress];
    return YES;
}
- (void)webView:(WKWebView *)page decidePolicyForNavigationAction:(WKNavigationAction *)action
 decisionHandler:(void (^)(WKNavigationActionPolicy))decision {
    BOOL allowed = webURL(action.request.URL);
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
    if (!self.lastKey || !webURL(page.URL)) return;
    [NSUserDefaults.standardUserDefaults setObject:page.URL.absoluteString forKey:self.lastKey];
    if (!self.address.isEditing) self.address.text = page.URL.absoluteString;
}
- (void)webView:(WKWebView *)page didCommitNavigation:(WKNavigation *)navigation {
    [self rememberURL:page];
}
- (void)observeValueForKeyPath:(NSString *)key ofObject:(id)object change:(NSDictionary *)change context:(void *)context {
    if ([key isEqual:@"title"]) self.title = self.page.title.length ? self.page.title : @"Browser";
    else if ([key isEqual:@"URL"] && !self.page.loading) [self rememberURL:self.page];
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

// Unlink before asynchronous removal: a newly created session with the old
// id must not inherit its cookies even if WebKit is still closing the sheet.
static NSString *const storePrefix = @"sessionBrowser.store.";
static NSString *const pendingKey = @"sessionBrowser.pendingRemoval";
static __weak MoomuxPhoneBrowser *presentedBrowser;

void moomux_sweep_browsers(const char *computer, const char *sessions) {
    NSUserDefaults *defaults = NSUserDefaults.standardUserDefaults;
    NSArray *ids = [NSJSONSerialization JSONObjectWithData:[@(sessions) dataUsingEncoding:NSUTF8StringEncoding]
                                                   options:0 error:nil];
    if (![ids isKindOfClass:NSArray.class]) return;
    NSSet *live = [NSSet setWithArray:ids];
    NSMutableSet *pending = [NSMutableSet setWithArray:[defaults stringArrayForKey:pendingKey] ?: @[]];
    for (NSString *key in defaults.dictionaryRepresentation) {
        if (![key hasPrefix:storePrefix]) continue;
        NSString *owner = [key substringFromIndex:storePrefix.length];
        NSArray *pair = [NSJSONSerialization JSONObjectWithData:[owner dataUsingEncoding:NSUTF8StringEncoding]
                                                       options:0 error:nil];
        if (![pair isKindOfClass:NSArray.class] || pair.count != 2 ||
            ![pair[0] isEqual:@(computer)] || [live containsObject:pair[1]]) continue;
        NSString *identifier = [defaults stringForKey:key];
        if (!identifier) continue;
        [pending addObject:identifier];
        NSString *urlKey = [@"sessionBrowser.url." stringByAppendingString:identifier];
        if ([presentedBrowser.lastKey isEqual:urlKey]) {
            presentedBrowser.lastKey = nil;
            presentedBrowser.terminalInstance = nil;
            presentedBrowser.page.navigationDelegate = nil;
            [presentedBrowser.page stopLoading];
            [presentedBrowser dismissViewControllerAnimated:YES completion:nil];
        }
        [defaults removeObjectForKey:urlKey];
        [defaults removeObjectForKey:key];
    }
    static NSMutableSet *removing;
    if (!removing) removing = [NSMutableSet new];
    if (!pending.count) return;
    [defaults setObject:pending.allObjects forKey:pendingKey];
    for (NSString *text in pending) {
        if ([removing containsObject:text]) continue;
        [removing addObject:text];
        [WKWebsiteDataStore removeDataStoreForIdentifier:[[NSUUID alloc] initWithUUIDString:text] completionHandler:^(NSError *error) {
            [removing removeObject:text];
            if (error) return;
            NSMutableArray *remaining = [[defaults stringArrayForKey:pendingKey] mutableCopy];
            [remaining removeObject:text];
            [defaults setObject:remaining forKey:pendingKey];
        }];
    }
}

bool moomux_phone_browser(void *controller, void *webview, const char *instance,
                          const char *hostname, const char *owner, const char *url) {
    UIViewController *parent = (__bridge UIViewController *)controller;
    if (!parent.view.window || parent.presentedViewController) return false;
    NSUserDefaults *defaults = NSUserDefaults.standardUserDefaults;
    NSString *key = [storePrefix stringByAppendingString:@(owner)];
    NSUUID *identifier = [[NSUUID alloc] initWithUUIDString:[defaults stringForKey:key] ?: @""];
    if (!identifier) {
        identifier = NSUUID.UUID;
        [defaults setObject:identifier.UUIDString forKey:key];
    }
    // Core's ipc.TailnetProxyPort is fixed, independent of its IPC port.
    nw_endpoint_t endpoint = nw_endpoint_create_host(hostname, "45877");
    nw_proxy_config_t proxy = nw_proxy_config_create_http_connect(endpoint, NULL);
    if (!proxy) return false;
    nw_proxy_config_set_failover_allowed(proxy, false);
    WKWebsiteDataStore *store = [WKWebsiteDataStore dataStoreForIdentifier:identifier];
    store.proxyConfigurations = @[proxy];
    // Fresh configuration: remote content has no Tauri message handlers.
    WKWebViewConfiguration *config = [WKWebViewConfiguration new];
    config.websiteDataStore = store;
    MoomuxPhoneBrowser *browser = [MoomuxPhoneBrowser new];
    presentedBrowser = browser;
    browser.terminalWebView = (__bridge WKWebView *)webview;
    browser.terminalInstance = @(instance);
    browser.hostname = @(hostname);
    browser.lastKey = [@"sessionBrowser.url." stringByAppendingString:identifier.UUIDString];
    browser.initial = url ? @(url) : [defaults stringForKey:browser.lastKey];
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
    if (target && webURL(target)) [UIApplication.sharedApplication openURL:target options:@{} completionHandler:nil];
}
