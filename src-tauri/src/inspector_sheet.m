#import <AppKit/AppKit.h>
#import <WebKit/WebKit.h>
#import "inspector_routing.h"
#include <stdbool.h>

static MoomuxTagResult routeTag(NSURL *url, BOOL mergeRight, BOOL external) {
    NSWorkspace *workspace = NSWorkspace.sharedWorkspace;
    return MoomuxRouteTag(url, mergeRight, external,
        ^BOOL(NSURL *target) { return [workspace URLForApplicationToOpenURL:target] != nil; },
        ^BOOL(NSURL *target) { return [workspace openURL:target]; });
}

// This view has no Tauri handlers, scripts or custom URL schemes. Apply the
// same navigation policy to redirects and links inside the remote page.
@interface MoomuxTagNavigation : NSObject <WKNavigationDelegate>
@property(nonatomic, strong) NSTextField *status;
@property(nonatomic, strong) NSButton *retry;
@property(nonatomic, strong) NSURL *url;
@end

@implementation MoomuxTagNavigation
- (void)webView:(WKWebView *)view decidePolicyForNavigationAction:(WKNavigationAction *)action
    decisionHandler:(void (^)(WKNavigationActionPolicy))decide {
    BOOL allowed = action.targetFrame != nil && MoomuxIsWebTag(action.request.URL);
    if (!allowed && action.navigationType == WKNavigationTypeLinkActivated)
        self.status.stringValue = @"This link cannot open in the sheet.";
    decide(allowed ? WKNavigationActionPolicyAllow : WKNavigationActionPolicyCancel);
}
- (void)webView:(WKWebView *)view didCommitNavigation:(WKNavigation *)navigation {
    self.status.stringValue = view.URL.absoluteString ?: @"";
    self.retry.hidden = YES;
}
- (void)failed:(NSError *)error {
    if (error.code == NSURLErrorCancelled) return;
    self.status.stringValue = error.localizedDescription;
    self.retry.hidden = NO;
}
- (void)webView:(WKWebView *)view didFailProvisionalNavigation:(WKNavigation *)navigation withError:(NSError *)error {
    [self failed:error];
}
- (void)webView:(WKWebView *)view didFailNavigation:(WKNavigation *)navigation withError:(NSError *)error {
    [self failed:error];
}
- (void)retryLoad:(NSButton *)sender {
    sender.hidden = YES;
    WKWebView *view = (WKWebView *)sender.superview.subviews.firstObject;
    self.status.stringValue = self.url.absoluteString ?: @"";
    [view loadRequest:[NSURLRequest requestWithURL:self.url]];
}
@end

bool moomux_show_inspector_tag(WKWebView *parent, const char *text, bool mergeRight) {
    NSURL *url = [NSURL URLWithString:[NSString stringWithUTF8String:text]];
    NSWindow *window = parent.window;
    if (!window || window.attachedSheet) return false;
    MoomuxTagResult route = routeTag(url, mergeRight, NO);
    if (route != MoomuxTagNeedsSheet) return route == MoomuxTagOpened;

    CGFloat width = MAX(320, MIN(1000, window.contentView.bounds.size.width - 160));
    CGFloat height = MAX(180, MIN(680, window.contentView.bounds.size.height - 200));
    WKWebViewConfiguration *config = [WKWebViewConfiguration new];
    if (@available(macOS 14.0, *)) {
        NSUUID *identifier = [[NSUUID alloc] initWithUUIDString:@"1DB7B35C-ABBA-4858-BE4A-41CEDF523B4D"];
        config.websiteDataStore = [WKWebsiteDataStore dataStoreForIdentifier:identifier];
    } else {
        config.websiteDataStore = WKWebsiteDataStore.nonPersistentDataStore;
    }
    WKWebView *web = [[WKWebView alloc] initWithFrame:NSMakeRect(0, 0, width, height) configuration:config];
    MoomuxTagNavigation *navigation = [MoomuxTagNavigation new];
    navigation.url = url;
    navigation.status = [NSTextField labelWithString:url.absoluteString];
    navigation.status.frame = NSMakeRect(0, height + 4, width - 70, 20);
    navigation.retry = [NSButton buttonWithTitle:@"Retry" target:navigation action:@selector(retryLoad:)];
    navigation.retry.frame = NSMakeRect(width - 64, height + 1, 64, 24);
    navigation.retry.hidden = YES;
    navigation.status.lineBreakMode = NSLineBreakByTruncatingMiddle;
    web.navigationDelegate = navigation;
    NSView *content = [[NSView alloc] initWithFrame:NSMakeRect(0, 0, width, height + 24)];
    [content addSubview:web];
    [content addSubview:navigation.status];
    [content addSubview:navigation.retry];
    NSAlert *sheet = [NSAlert new];
    sheet.messageText = @"Session link";
    sheet.accessoryView = content;
    [sheet addButtonWithTitle:@"Done"].keyEquivalent = @"\e";
    [sheet addButtonWithTitle:@"Open Externally"];
    [sheet beginSheetModalForWindow:window completionHandler:^(NSModalResponse response) {
        [web stopLoading];
        web.navigationDelegate = nil;
        (void)navigation.status; // WKWebView holds its delegate weakly until dismissal.
        if (response == NSAlertSecondButtonReturn && routeTag(url, NO, YES) != MoomuxTagOpened) {
            NSAlert *failure = [NSAlert new];
            failure.messageText = @"Could not open the link externally.";
            [failure beginSheetModalForWindow:window completionHandler:nil];
        }
    }];
    [web loadRequest:[NSURLRequest requestWithURL:url]];
    return true;
}
