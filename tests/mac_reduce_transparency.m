#import <WebKit/WebKit.h>
#include <stdlib.h>

// The Reduce Transparency bridge (src-tauri/src/reduce_transparency.m, shared by the Mac and iPhone):
// the attribute reaches the open page at once and every later document, and the newest setting wins.
void moomux_apply_reduce_transparency(WKWebView *web, bool reduce);
void moomux_apply_voice_over(WKWebView *web, bool enabled);
void moomux_install_voice_over(void *webview);

@interface Loads : NSObject <WKNavigationDelegate>
@property BOOL done;
@end
@implementation Loads
- (void)webView:(WKWebView *)web didFinishNavigation:(WKNavigation *)navigation { self.done = YES; }
@end

static void spin(BOOL (^until)(void)) {
    NSDate *deadline = [NSDate dateWithTimeIntervalSinceNow:20];
    while (!until()) {
        if ([deadline timeIntervalSinceNow] < 0) { NSLog(@"Timed out"); exit(1); }
        [NSRunLoop.currentRunLoop runMode:NSDefaultRunLoopMode beforeDate:[NSDate dateWithTimeIntervalSinceNow:.05]];
    }
}

static void load(WKWebView *web, Loads *loads) {
    loads.done = NO;
    [web loadHTMLString:@"<!doctype html><title>t</title>" baseURL:[NSURL URLWithString:@"https://moomux.test/"]];
    spin(^{ return loads.done; });
}

static void expect_value(WKWebView *web, NSString *script, id expected, NSString *step) {
    __block id value = nil;
    __block BOOL answered = NO;
    [web evaluateJavaScript:script completionHandler:^(id result, NSError *error) {
        value = error ? error.localizedDescription : result;
        answered = YES;
    }];
    spin(^{ return answered; });
    if (![value isEqual:expected]) { NSLog(@"%@: expected %@, got %@", step, expected, value); exit(1); }
}

static void expect(WKWebView *web, NSString *expected, NSString *step) {
    expect_value(web, @"document.documentElement.dataset.transparency ?? 'none'", expected, step);
}

int main(void) {
    @autoreleasepool {
        [NSApplication sharedApplication];
        WKWebView *web = [[WKWebView alloc] initWithFrame:NSMakeRect(0, 0, 100, 100)
            configuration:[WKWebViewConfiguration new]];
        Loads *loads = [Loads new];
        web.navigationDelegate = loads;
        load(web, loads);
        expect(web, @"none", @"before");
        moomux_apply_reduce_transparency(web, true);
        expect(web, @"reduce", @"the open page");
        load(web, loads);
        expect(web, @"reduce", @"after a reload");
        moomux_apply_reduce_transparency(web, false);
        expect(web, @"none", @"turned off on the open page");
        load(web, loads);
        expect(web, @"none", @"turned off after a reload");
        moomux_apply_reduce_transparency(web, true);
        load(web, loads);
        expect(web, @"reduce", @"turned on again after a reload");

        moomux_install_voice_over((__bridge void *)web);
        expect_value(web, @"window.moomuxVoiceOver", @(NSWorkspace.sharedWorkspace.isVoiceOverEnabled),
            @"VoiceOver on the open page");
        [web evaluateJavaScript:@"window.addEventListener('moomux-voice-over', () => { window.voiceOverEvent = window.moomuxVoiceOver; });"
            completionHandler:nil];
        moomux_apply_voice_over(web, true);
        expect_value(web, @"window.voiceOverEvent", @YES, @"VoiceOver change on the open page");
        moomux_apply_voice_over(web, false);
        load(web, loads);
        expect_value(web, @"window.moomuxVoiceOver", @NO, @"VoiceOver after a reload");
    }
    return 0;
}
