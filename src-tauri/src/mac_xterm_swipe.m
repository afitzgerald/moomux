#import <WebKit/WebKit.h>
#import "inspector_routing.h"
#import "../../native/ghostty/Sources/CWindowSwipe/include/WindowSwipe.h"

// WKWebView's DOM wheel event doesn't carry the NSEvent phases. Observe only
// this window and only consume a classified swipe over the registered pane.
@interface MoomuxXtermSwipe : NSObject <WKScriptMessageHandler>
@property(nonatomic, weak) WKWebView *web;
@property(nonatomic, copy) NSString *instance;
@property(nonatomic) NSInteger revision;
@property(nonatomic) NSRect rect;
@property(nonatomic, strong) id monitor;
@end

@implementation MoomuxXtermSwipe {
    MoomuxWindowSwipe _gesture;
}
- (void)dealloc { if (_monitor) [NSEvent removeMonitor:_monitor]; }
- (NSEvent *)scroll:(NSEvent *)event {
    WKWebView *web = self.web;
    if (!web.window || event.window != web.window) return event;
    NSRect viewport = NSIntersectionRect([web convertRect:web.window.contentLayoutRect fromView:nil], web.bounds);
    NSPoint p = [web convertPoint:event.locationInWindow fromView:nil];
    CGFloat zoom = web.pageZoom;
    NSPoint client = NSMakePoint((p.x - NSMinX(viewport)) / zoom,
        (web.isFlipped ? p.y - NSMinY(viewport) : NSMaxY(viewport) - p.y) / zoom);
    if (!NSPointInRect(client,self.rect) || NSEvent.pressedMouseButtons ||
        (event.modifierFlags & (NSEventModifierFlagControl | NSEventModifierFlagShift |
                                NSEventModifierFlagCommand | NSEventModifierFlagOption))) {
        _gesture = (MoomuxWindowSwipe){0};
        return event;
    }
    int delta;
    if (!MoomuxScroll(&_gesture, event.phase, event.momentumPhase, event.isDirectionInvertedFromDevice,
                      event.scrollingDeltaX, event.scrollingDeltaY, &delta)) return event;
    if (delta) {
        [web callAsyncJavaScript:@"window.dispatchEvent(new CustomEvent('moomux-xterm-swipe',{detail:target}))"
            arguments:@{@"target":@{@"instance":self.instance, @"revision":@(self.revision), @"delta":@(delta),
                                     @"x":@(client.x), @"y":@(client.y)}}
            inFrame:nil inContentWorld:WKContentWorld.pageWorld completionHandler:nil];
    }
    return nil;
}
- (void)userContentController:(WKUserContentController *)controller didReceiveScriptMessage:(WKScriptMessage *)message {
    WKSecurityOrigin *origin = message.frameInfo.securityOrigin;
    if (!message.frameInfo.isMainFrame || !MoomuxBundledOrigin(origin.protocol, origin.host) ||
        ![message.body isKindOfClass:NSDictionary.class]) return;
    NSDictionary *body = message.body;
    NSString *instance = body[@"instance"];
    if (![instance isKindOfClass:NSString.class]) return;
    if (!body[@"rect"]) {
        if (![instance isEqual:self.instance]) return;
        if (_monitor) [NSEvent removeMonitor:_monitor];
        _monitor = nil;
        self.instance = nil;
    } else {
        NSDictionary *r = body[@"rect"];
        if (![r isKindOfClass:NSDictionary.class] || ![body[@"revision"] isKindOfClass:NSNumber.class]) return;
        for (NSString *key in @[@"x", @"y", @"width", @"height"])
            if (![r[key] isKindOfClass:NSNumber.class]) return;
        self.rect = NSMakeRect([r[@"x"] doubleValue], [r[@"y"] doubleValue], [r[@"width"] doubleValue], [r[@"height"] doubleValue]);
        self.instance = instance;
        self.revision = [body[@"revision"] integerValue];
        if (!_monitor) {
            __weak MoomuxXtermSwipe *weak = self;
            _monitor = [NSEvent addLocalMonitorForEventsMatchingMask:NSEventMaskScrollWheel handler:^NSEvent *(NSEvent *event) {
                MoomuxXtermSwipe *owner = weak;
                return owner ? [owner scroll:event] : event;
            }];
        }
    }
    _gesture = (MoomuxWindowSwipe){0};
}
@end

void moomux_install_xterm_swipe(WKWebView *web) {
    MoomuxXtermSwipe *swipe = [MoomuxXtermSwipe new];
    swipe.web = web;
    [web.configuration.userContentController addScriptMessageHandler:swipe name:@"moomuxXtermSwipe"];
}
