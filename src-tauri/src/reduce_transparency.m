#import <WebKit/WebKit.h>
#if TARGET_OS_IPHONE
#import <UIKit/UIKit.h>
#else
#import <AppKit/AppKit.h>
#endif

// The system's Reduce Transparency setting, for the page. WebKit has no prefers-reduced-transparency,
// so the page gets <html data-transparency="reduce">, which glass-controls' tokens treat as that media
// query: solid chrome whatever the in-app Transparency level, which stays saved as it is.

static bool moomux_system_reduces_transparency(void) {
#if TARGET_OS_IPHONE
    return UIAccessibilityIsReduceTransparencyEnabled();
#else
    return NSWorkspace.sharedWorkspace.accessibilityDisplayShouldReduceTransparency;
#endif
}

// Sets the attribute on the current document and on every later one. User scripts run in the order
// they were added, so the newest one wins; the setting changes rarely, so the list stays short.
void moomux_apply_reduce_transparency(WKWebView *web, bool reduce) {
    NSString *source = reduce ? @"document.documentElement.dataset.transparency = 'reduce';"
        : @"delete document.documentElement.dataset.transparency;";
    [web.configuration.userContentController addUserScript:[[WKUserScript alloc] initWithSource:source
        injectionTime:WKUserScriptInjectionTimeAtDocumentStart forMainFrameOnly:YES]];
    // Tauri may have started the first document before setup reached WebKit.
    [web evaluateJavaScript:source completionHandler:nil];
}

void moomux_install_reduce_transparency(void *webview) {
    __weak WKWebView *web = (__bridge WKWebView *)webview;
    moomux_apply_reduce_transparency(web, moomux_system_reduces_transparency());
#if TARGET_OS_IPHONE
    NSNotificationCenter *center = NSNotificationCenter.defaultCenter;
    NSNotificationName name = UIAccessibilityReduceTransparencyStatusDidChangeNotification;
#else
    NSNotificationCenter *center = NSWorkspace.sharedWorkspace.notificationCenter;
    NSNotificationName name = NSWorkspaceAccessibilityDisplayOptionsDidChangeNotification;
#endif
    [center addObserverForName:name object:nil queue:NSOperationQueue.mainQueue usingBlock:^(NSNotification *__unused note) {
        WKWebView *strong = web;
        if (strong) moomux_apply_reduce_transparency(strong, moomux_system_reduces_transparency());
    }];
}
