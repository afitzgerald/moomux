// Injected into the disposable app (DYLD_INSERT_LIBRARIES). On SIGUSR2 it sends one "a" key
// down and up through NSApplication, so AppKit routes it to the key window's first responder
// as it does a hardware key. tests/mac_key.swift needs Accessibility permission to post a
// CGEvent; this works without it.
#import <AppKit/AppKit.h>
#include <signal.h>

static void press(BOOL down) {
    NSWindow *window = NSApp.keyWindow ?: NSApp.mainWindow;
    NSEvent *event = [NSEvent keyEventWithType:down ? NSEventTypeKeyDown : NSEventTypeKeyUp location:NSZeroPoint
        modifierFlags:0 timestamp:NSProcessInfo.processInfo.systemUptime windowNumber:window.windowNumber
        context:nil characters:@"a" charactersIgnoringModifiers:@"a" isARepeat:NO keyCode:0];
    [NSApp sendEvent:event];
}
__attribute__((constructor)) static void setup(void) {
    unsetenv("DYLD_INSERT_LIBRARIES");
    signal(SIGUSR2, SIG_IGN);
    static dispatch_source_t source;
    source = dispatch_source_create(DISPATCH_SOURCE_TYPE_SIGNAL, SIGUSR2, 0, dispatch_get_main_queue());
    dispatch_source_set_event_handler(source, ^{ press(YES); press(NO); });
    dispatch_resume(source);
}
