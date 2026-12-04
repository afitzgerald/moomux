#import <AppKit/AppKit.h>

static NSString *const MainWindowFrame = @"MoomuxPreviewMainWindow";

static BOOL hasReachableTitleBar(NSWindow *window) {
    NSRect frame = window.frame;
    NSRect titleBar = NSMakeRect(NSMinX(frame), NSMaxY(frame) - 28, NSWidth(frame), 28);
    for (NSScreen *screen in NSScreen.screens) {
        NSRect visible = NSIntersectionRect(titleBar, screen.visibleFrame);
        if (NSWidth(visible) >= MIN(80, NSWidth(titleBar)) && NSHeight(visible) >= 20) return YES;
    }
    return NO;
}

void moomux_install_window_frame(void *nativeWindow) {
    NSWindow *window = (__bridge NSWindow *)nativeWindow;
    NSRect defaultFrame = window.frame;
    // AppKit saves the normal frame when the window moves, resizes, or closes.
    // Restore first so startup layout does not replace the saved position.
    if ([window setFrameUsingName:MainWindowFrame] && !hasReachableTitleBar(window)) {
        [window setFrame:defaultFrame display:NO];
    }
    [window setFrameAutosaveName:MainWindowFrame];
}
