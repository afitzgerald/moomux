#import <AppKit/AppKit.h>
#import <WebKit/WebKit.h>
#import "inspector_routing.h"

// Paths only, never file contents. A DOM File basename by itself cannot
// identify an absolute local path. Reject any mismatch instead of guessing.
static NSArray<NSString *> *MoomuxMatchingPaths(NSArray<NSURL *> *urls, NSArray *names) {
    if (urls.count != names.count) return nil;
    NSMutableArray *paths = [NSMutableArray new];
    for (NSUInteger i = 0; i < urls.count; i++) {
        NSURL *url = urls[i];
        if (!url.isFileURL || (url.host.length && ![url.host.lowercaseString isEqual:@"localhost"]) ||
            !url.path.isAbsolutePath || ![url.lastPathComponent isEqual:names[i]] ||
            [url.path rangeOfCharacterFromSet:NSCharacterSet.controlCharacterSet].location != NSNotFound) return nil;
        [paths addObject:url.path];
    }
    return paths;
}

// A screenshot thumbnail or another file promise can produce a DOM File
// without providing an original file URL. Distinguish that case from a
// mismatch, so the web view can save the bytes it actually received.
id MoomuxDropPaths(NSPasteboard *board, NSInteger stamp, NSArray *names) {
    if (!names.count || board.changeCount != stamp) return nil;
    NSArray<NSURL *> *urls = [board readObjectsForClasses:@[NSURL.class]
        options:@{NSPasteboardURLReadingFileURLsOnlyKey:@YES}];
    id result = urls.count ? MoomuxMatchingPaths(urls, names) : NSNull.null;
    return board.changeCount == stamp ? result : nil;
}

@interface MoomuxTerminalDropPaths : NSObject <WKScriptMessageHandlerWithReply>
@property(nonatomic, strong) NSNumber *stamp;
@end

@implementation MoomuxTerminalDropPaths
- (void)userContentController:(WKUserContentController *)controller didReceiveScriptMessage:(WKScriptMessage *)message
                 replyHandler:(void (^)(id, NSString *))reply {
    WKSecurityOrigin *origin = message.frameInfo.securityOrigin;
    if (!message.frameInfo.isMainFrame || !MoomuxBundledOrigin(origin.protocol, origin.host) ||
        ![message.body isKindOfClass:NSDictionary.class]) {
        reply(nil, @"Terminal drop unavailable"); return;
    }
    NSDictionary *body = message.body;
    NSPasteboard *board = [NSPasteboard pasteboardWithName:NSPasteboardNameDrag];
    if ([body[@"op"] isEqual:@"stamp"]) {
        self.stamp = @(board.changeCount);
        reply(self.stamp, nil);
        return;
    }
    NSNumber *stamp = self.stamp;
    if (![body[@"op"] isEqual:@"paths"] || ![body[@"names"] isKindOfClass:NSArray.class] ||
        ![body[@"names"] count] || ![body[@"stamp"] isKindOfClass:NSNumber.class]) {
        reply(nil, @"Invalid terminal drop request"); return;
    }
    // WebKit may deliver a promised file after the source has cleared the
    // board. Expired metadata must never supply an original path.
    if (![stamp isEqual:body[@"stamp"]]) { reply(NSNull.null, nil); return; }
    self.stamp = nil;
    id paths = MoomuxDropPaths(board, stamp.integerValue, body[@"names"]);
    if (board.changeCount != stamp.integerValue) { reply(NSNull.null, nil); return; }
    reply(paths, paths ? nil : @"Finder drag did not contain matching file URLs");
}
@end

void moomux_install_terminal_drop(WKWebView *web) {
    [web.configuration.userContentController addScriptMessageHandlerWithReply:[MoomuxTerminalDropPaths new]
        contentWorld:WKContentWorld.pageWorld name:@"moomuxDropPaths"];
}
