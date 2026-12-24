// Native regression check for opening the page after a redirect in the default browser.
// Built and run by mac_browser_external.py against its loopback page.
#import <AppKit/AppKit.h>
#import <objc/runtime.h>
#import "../src-tauri/src/mac_browser.m"

WKWebsiteDataStore *MoomuxBrowserDataStore(NSString *owner, NSString *hostname, NSString **lastKey) {
    return WKWebsiteDataStore.nonPersistentDataStore;
}
void moomux_sweep_browsers(const char *computer, const char *sessions) {}

static NSURL *opened;
static BOOL captureOpen(id self, SEL selector, NSURL *url) {
    opened = url;
    return YES;
}

static void snapshot(NSWindow *window, NSString *path, NSAppearanceName appearance) {
    window.appearance = [NSAppearance appearanceNamed:appearance];
    [window displayIfNeeded];
    NSView *content = window.contentView;
    NSBitmapImageRep *bitmap = [content bitmapImageRepForCachingDisplayInRect:content.bounds];
    [content cacheDisplayInRect:content.bounds toBitmapImageRep:bitmap];
    [[bitmap representationUsingType:NSBitmapImageFileTypePNG properties:@{}] writeToFile:path atomically:YES];
}

int main(int argc, const char *argv[]) {
    if (argc != 2) return 2;
    @autoreleasepool {
        [NSApplication sharedApplication];
        MoomuxMacBrowser *browser = [[MoomuxMacBrowser alloc]
            initWithStore:WKWebsiteDataStore.nonPersistentDataStore hostname:@"localhost" lastKey:nil];
        NSCAssert(!browser.external.enabled, @"No page must not offer an external opener");
        [browser open:@(argv[1])];
        NSDate *deadline = [NSDate dateWithTimeIntervalSinceNow:15];
        while ((!browser.external.enabled || ![browser.page.URL.path isEqual:@"/"]) &&
               [deadline timeIntervalSinceNow] > 0) {
            [NSRunLoop.currentRunLoop runUntilDate:[NSDate dateWithTimeIntervalSinceNow:0.05]];
        }
        NSCAssert(browser.external.enabled, @"A loaded web page must offer an external opener");
        NSCAssert([browser.page.URL.path isEqual:@"/"], @"The fixture must redirect to its final URL");
        Method method = class_getInstanceMethod(NSWorkspace.class, @selector(openURL:));
        IMP original = method_setImplementation(method, (IMP)captureOpen);
        [browser.external performClick:nil];
        method_setImplementation(method, original);
        NSCAssert([opened isEqual:browser.page.URL], @"The default browser must receive the current URL");
        snapshot(browser.window, @".build/mac-l.png", NSAppearanceNameAqua);
        snapshot(browser.window, @".build/mac-d.png", NSAppearanceNameDarkAqua);
        NSString *failed = @"http://localhost:1/unavailable";
        browser.address.stringValue = failed;
        [browser loadAddress];
        deadline = [NSDate dateWithTimeIntervalSinceNow:15];
        while (browser.message.hidden && [deadline timeIntervalSinceNow] > 0) {
            [NSRunLoop.currentRunLoop runUntilDate:[NSDate dateWithTimeIntervalSinceNow:0.05]];
        }
        NSCAssert(!browser.message.hidden, @"The fixture must fail to load");
        NSCAssert(browser.external.enabled, @"A failed page must still offer the external opener");
        opened = nil;
        original = method_setImplementation(method, (IMP)captureOpen);
        [browser.external performClick:nil];
        method_setImplementation(method, original);
        NSCAssert([opened.absoluteString isEqual:failed], @"The failed address must reach the default browser");
        [browser.window close];
        puts("PASS: Mac external browser receives the current URL after redirect and the attempted URL after failure");
    }
    return 0;
}
