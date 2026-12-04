#import <AppKit/AppKit.h>

// Always called on the AppKit main thread. A delayed authorization result
// must reapply the latest count rather than restore the first waiting host.
static NSString *label;
void moomux_set_dock_waiting_count(NSUInteger count) {
    label = count ? [@(count) stringValue] : nil;
    NSApp.dockTile.badgeLabel = label;
}

void moomux_refresh_dock_authorization(void) {
    // AppKit can suppress a label set before badge permission was granted.
    NSApp.dockTile.badgeLabel = label;
}
