#import <Foundation/Foundation.h>

typedef NS_ENUM(NSInteger, MoomuxTagResult) {
    MoomuxTagRejected, MoomuxTagOpened, MoomuxTagNeedsSheet, MoomuxTagOpenFailed
};

// The bundled page's origin: tauri://localhost. A debug build also accepts the local server that
// `cargo tauri dev` serves the same bundle from (lib.rs bundled_origin and require_main_window).
BOOL MoomuxBundledOrigin(NSString *scheme, NSString *host);
BOOL MoomuxIsWebTag(NSURL *url);
NSURL *MoomuxMergeRightURL(NSURL *url);
BOOL MoomuxOpenPhoneWebLink(NSURL *url, BOOL preferMergeRight, BOOL (^installed)(NSURL *),
                            void (^openURL)(NSURL *, void (^)(BOOL)));
MoomuxTagResult MoomuxRouteTag(NSURL *url, BOOL mergeRight, BOOL external,
                               BOOL (^installed)(NSURL *), BOOL (^openURL)(NSURL *));
BOOL MoomuxOpenTerminalWebLink(NSURL *url, BOOL mergeRight,
                               BOOL (^installed)(NSURL *), BOOL (^openURL)(NSURL *));
