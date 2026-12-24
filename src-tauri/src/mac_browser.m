// The Mac's session browser for dev servers on a remote computer, as on the iPhone
// (phone_browser.m): one window per computer and session, every request through the
// computer's core proxy. A native WKWebView, so remote pages get no Tauri bridge.
#import <AppKit/AppKit.h>
#import "browser_stores.h"

@interface MoomuxMacBrowser : NSObject <NSWindowDelegate, NSTextFieldDelegate, WKNavigationDelegate>
@property(nonatomic, strong) NSWindow *window;
@property(nonatomic, strong) WKWebView *page;
@property(nonatomic, strong) NSTextField *address;
@property(nonatomic, strong) NSTextField *message;
@property(nonatomic, strong) NSButton *external;
@property(nonatomic, strong) NSURL *externalURL;
@property(nonatomic, copy) NSString *lastKey;
@property(nonatomic, copy) NSString *hostname;
@property(nonatomic, strong) WKNavigation *loading;
@end

// Open windows by lastKey, which names the session's data store.
static NSMutableDictionary<NSString *, MoomuxMacBrowser *> *openBrowsers;

@implementation MoomuxMacBrowser
- (instancetype)initWithStore:(WKWebsiteDataStore *)store hostname:(NSString *)hostname lastKey:(NSString *)lastKey {
    if (!(self = [super init])) return nil;
    self.hostname = hostname;
    self.lastKey = lastKey;
    // Fresh configuration: remote content has no Tauri message handlers.
    WKWebViewConfiguration *config = [WKWebViewConfiguration new];
    config.websiteDataStore = store;
    self.page = [[WKWebView alloc] initWithFrame:NSZeroRect configuration:config];
    self.page.navigationDelegate = self;
    self.page.allowsBackForwardNavigationGestures = YES;
    [self.page addObserver:self forKeyPath:@"title" options:0 context:NULL];
    [self.page addObserver:self forKeyPath:@"URL" options:0 context:NULL];

    self.address = [NSTextField textFieldWithString:@""];
    self.address.placeholderString = @"localhost:3000/app";
    self.address.accessibilityLabel = @"Server address";
    self.address.delegate = self;
    self.address.target = self;
    self.address.action = @selector(loadAddress);
    NSButton *reload = [NSButton buttonWithImage:[NSImage imageWithSystemSymbolName:@"arrow.clockwise"
                                                               accessibilityDescription:@"Reload"]
                                          target:self action:@selector(reloadPage)];
    reload.bezelStyle = NSBezelStyleTexturedRounded;
    self.external = [NSButton buttonWithImage:[NSImage imageWithSystemSymbolName:@"arrow.up.right.square"
                                                    accessibilityDescription:@"Open in Default Browser"]
                                           target:self action:@selector(openExternally)];
    self.external.bezelStyle = NSBezelStyleTexturedRounded;
    self.external.toolTip = @"Open in Default Browser";
    self.external.enabled = NO;
    NSStackView *bar = [NSStackView stackViewWithViews:@[self.address, reload, self.external]];
    bar.edgeInsets = NSEdgeInsetsMake(8, 12, 8, 12);
    self.message = [NSTextField wrappingLabelWithString:
        [NSString stringWithFormat:@"Open a dev server. Addresses resolve on %@.", hostname]];
    self.message.alignment = NSTextAlignmentCenter;
    self.message.textColor = NSColor.secondaryLabelColor;
    NSStackView *stack = [NSStackView stackViewWithViews:@[bar, self.message, self.page]];
    stack.orientation = NSUserInterfaceLayoutOrientationVertical;
    stack.spacing = 0;
    [stack setHuggingPriority:NSLayoutPriorityDefaultLow forOrientation:NSLayoutConstraintOrientationVertical];
    [self.page setContentHuggingPriority:NSLayoutPriorityDefaultLow forOrientation:NSLayoutConstraintOrientationVertical];

    self.window = [[NSWindow alloc] initWithContentRect:NSMakeRect(0, 0, 1100, 760)
        styleMask:NSWindowStyleMaskTitled | NSWindowStyleMaskClosable | NSWindowStyleMaskMiniaturizable | NSWindowStyleMaskResizable
        backing:NSBackingStoreBuffered defer:NO];
    self.window.releasedWhenClosed = NO;
    self.window.delegate = self;
    self.window.title = @"Browser";
    self.window.subtitle = hostname;
    self.window.contentView = stack;
    [self.window center];
    return self;
}
- (void)loadAddress {
    NSString *text = [self.address.stringValue stringByTrimmingCharactersInSet:NSCharacterSet.whitespaceAndNewlineCharacterSet];
    BOOL schemed = [text rangeOfString:@"^[A-Za-z][A-Za-z0-9+.-]*://" options:NSRegularExpressionSearch].location != NSNotFound;
    NSURL *url = [NSURL URLWithString:schemed ? text : [@"http://" stringByAppendingString:text]];
    if (!MoomuxWebURL(url)) {
        self.externalURL = nil;
        self.external.enabled = NO;
        self.message.stringValue = @"Enter an HTTP or HTTPS address.";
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
    if (MoomuxWebURL(url)) [NSWorkspace.sharedWorkspace openURL:url];
}
- (void)open:(NSString *)url {
    if (url.length) {
        self.address.stringValue = url;
        [self loadAddress];
    }
    [NSApp activate];
    [self.window makeKeyAndOrderFront:nil];
    if (!url.length && !self.page.URL) [self.window makeFirstResponder:self.address];
}
- (void)windowWillClose:(NSNotification *)notification {
    [self.page stopLoading];
    if (self.lastKey) [openBrowsers removeObjectForKey:self.lastKey];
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
    if (self.window.firstResponder != self.address.currentEditor) self.address.stringValue = page.URL.absoluteString;
}
- (void)webView:(WKWebView *)page didCommitNavigation:(WKNavigation *)navigation {
    [self rememberURL:page];
}
- (void)observeValueForKeyPath:(NSString *)key ofObject:(id)object change:(NSDictionary *)change context:(void *)context {
    if ([key isEqual:@"title"]) self.window.title = self.page.title.length ? self.page.title : @"Browser";
    else if ([key isEqual:@"URL"] && !self.page.loading && self.message.hidden) [self rememberURL:self.page];
}
- (void)dealloc {
    [_page removeObserver:self forKeyPath:@"title"];
    [_page removeObserver:self forKeyPath:@"URL"];
}
- (void)webView:(WKWebView *)page didFailNavigation:(WKNavigation *)navigation withError:(NSError *)error {
    if (navigation != self.loading || ([error.domain isEqual:NSURLErrorDomain] && error.code == NSURLErrorCancelled)) return;
    self.message.stringValue = [NSString stringWithFormat:@"Couldn't open page: %@ Check the server and the browser proxy on %@.",
                                error.localizedDescription, self.hostname];
    self.message.hidden = NO;
}
- (void)webView:(WKWebView *)page didFailProvisionalNavigation:(WKNavigation *)navigation withError:(NSError *)error {
    [self webView:page didFailNavigation:navigation withError:error];
}
@end

void MoomuxBrowserEnded(NSString *lastKey) {
    MoomuxMacBrowser *browser = openBrowsers[lastKey];
    if (!browser) return;
    browser.lastKey = nil;
    browser.page.navigationDelegate = nil;
    [openBrowsers removeObjectForKey:lastKey];
    [browser.window close];
}

// Main thread. url may be NULL: then the session's last page, or an empty address field.
bool moomux_mac_browser(const char *hostname, const char *owner, const char *url) {
    if (!openBrowsers) openBrowsers = [NSMutableDictionary new];
    NSString *lastKey;
    WKWebsiteDataStore *store = MoomuxBrowserDataStore(@(owner), @(hostname), &lastKey);
    if (!store) return false;
    MoomuxMacBrowser *browser = openBrowsers[lastKey];
    if (!browser) {
        browser = [[MoomuxMacBrowser alloc] initWithStore:store hostname:@(hostname) lastKey:lastKey];
        openBrowsers[lastKey] = browser;
        if (!url) url = [NSUserDefaults.standardUserDefaults stringForKey:lastKey].UTF8String;
    }
    [browser open:url ? @(url) : nil];
    return true;
}
