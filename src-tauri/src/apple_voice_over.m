#import <WebKit/WebKit.h>
#import <objc/runtime.h>
#if TARGET_OS_IPHONE
#import <UIKit/UIKit.h>
#else
#import <AppKit/AppKit.h>
#endif

void moomux_apply_voice_over(WKWebView *web, bool enabled) {
    NSString *source = enabled
        ? @"window.moomuxVoiceOver = true; window.dispatchEvent(new Event('moomux-voice-over'));"
        : @"window.moomuxVoiceOver = false; window.dispatchEvent(new Event('moomux-voice-over'));";
    [web.configuration.userContentController addUserScript:[[WKUserScript alloc] initWithSource:source
        injectionTime:WKUserScriptInjectionTimeAtDocumentStart forMainFrameOnly:YES]];
    // The first page may already have started before Tauri installs this bridge.
    [web evaluateJavaScript:source completionHandler:nil];
}

@interface MoomuxVoiceOver : NSObject
@property(nonatomic, weak) WKWebView *web;
- (instancetype)initWithWeb:(WKWebView *)web;
@end

@implementation MoomuxVoiceOver
- (instancetype)initWithWeb:(WKWebView *)web {
    if ((self = [super init])) {
        self.web = web;
#if TARGET_OS_IPHONE
        [NSNotificationCenter.defaultCenter addObserver:self selector:@selector(statusChanged:)
            name:UIAccessibilityVoiceOverStatusDidChangeNotification object:nil];
#else
        [NSWorkspace.sharedWorkspace addObserver:self forKeyPath:@"voiceOverEnabled" options:0 context:NULL];
#endif
        [self publish];
    }
    return self;
}
- (void)dealloc {
#if TARGET_OS_IPHONE
    [NSNotificationCenter.defaultCenter removeObserver:self];
#else
    [NSWorkspace.sharedWorkspace removeObserver:self forKeyPath:@"voiceOverEnabled"];
#endif
}
- (void)publish {
#if TARGET_OS_IPHONE
    moomux_apply_voice_over(self.web, UIAccessibilityIsVoiceOverRunning());
#else
    moomux_apply_voice_over(self.web, NSWorkspace.sharedWorkspace.isVoiceOverEnabled);
#endif
}
#if TARGET_OS_IPHONE
- (void)statusChanged:(NSNotification *__unused)notification {
    [self publish];
}
#else
- (void)observeValueForKeyPath:(NSString *__unused)keyPath ofObject:(id __unused)object
    change:(NSDictionary *__unused)change context:(void *__unused)context {
    __weak MoomuxVoiceOver *observer = self;
    dispatch_async(dispatch_get_main_queue(), ^{ [observer publish]; });
}
#endif
@end

void moomux_install_voice_over(void *webview) {
    static char observerKey;
    WKWebView *web = (__bridge WKWebView *)webview;
    objc_setAssociatedObject(web, &observerKey, [[MoomuxVoiceOver alloc] initWithWeb:web], OBJC_ASSOCIATION_RETAIN_NONATOMIC);
}
