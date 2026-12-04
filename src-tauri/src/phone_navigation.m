#import <WebKit/WebKit.h>
#import <UIKit/UIGestureRecognizerSubclass.h>
#import <UIKit/UIViewController.h>
#import <objc/runtime.h>

// WebKit asks WKWebView for its form navigation strip. Keep that strip for
// forms, but let the pane's own accessory sit directly above the keyboard.
static char terminalInputActive;
static char terminalSideInsets;

static UIEdgeInsets moomux_terminal_side_occlusions(WKWebView *web) {
    UIEdgeInsets insets = UIEdgeInsetsZero;
    if (@available(iOS 27.1, *)) {
        CGRect bounds = web.bounds;
        for (UIViewReservedRegion *region in [web reservedRegionsOfKind:[UIViewReservedRegionKind occlusionRegionKind]]) {
            // UIKit reports this in the web view's coordinates, including touch margins.
            CGRect frame = CGRectIntersection(bounds, region.frame);
            if (CGRectIsEmpty(frame)) continue;
            CGFloat leftGap = CGRectGetMidX(frame) - CGRectGetMinX(bounds);
            CGFloat rightGap = CGRectGetMaxX(bounds) - CGRectGetMidX(frame);
            CGFloat verticalGap = MIN(CGRectGetMidY(frame) - CGRectGetMinY(bounds),
                                      CGRectGetMaxY(bounds) - CGRectGetMidY(frame));
            // Only project side obstructions onto the horizontal layout.
            // A centered region or one at the top or bottom is not a side gutter.
            if (CGRectGetMaxX(frame) <= CGRectGetMidX(bounds) && leftGap < verticalGap) {
                insets.left = MAX(insets.left, CGRectGetMaxX(frame) - CGRectGetMinX(bounds));
            } else if (CGRectGetMinX(frame) >= CGRectGetMidX(bounds) && rightGap < verticalGap) {
                insets.right = MAX(insets.right, CGRectGetMaxX(bounds) - CGRectGetMinX(frame));
            }
        }
    }
    return insets;
}

static void moomux_update_terminal_side_insets(WKWebView *web, BOOL documentReady) {
    UIWindow *window = web.window;
    if (!window || CGRectIsEmpty(web.bounds)) return;

    CGFloat left = 0, right = 0;
    UIEdgeInsets occlusions = moomux_terminal_side_occlusions(web);
    if (CGRectGetWidth(window.bounds) > CGRectGetHeight(window.bounds)) {
        UIEdgeInsets local = web.safeAreaInsets;
        left = local.left;
        right = local.right;
        // Project the window's safe rectangle into WebKit's own coordinates.
        // A web view already inset by its host must not count those edges twice.
        CGRect windowSafe = UIEdgeInsetsInsetRect(window.bounds, window.safeAreaInsets);
        CGRect safe = CGRectIntersection(web.bounds, [web convertRect:windowSafe fromView:window]);
        if (!CGRectIsEmpty(safe)) {
            left = MAX(left, CGRectGetMinX(safe) - CGRectGetMinX(web.bounds));
            right = MAX(right, CGRectGetMaxX(web.bounds) - CGRectGetMaxX(safe));
        }
    } else {
        occlusions = UIEdgeInsetsZero;
    }

    NSString *source = [NSString stringWithFormat:
        @"document.documentElement?.style.setProperty('--native-terminal-inset-left','%gpx');"
        "document.documentElement?.style.setProperty('--native-terminal-inset-right','%gpx');"
        "document.documentElement?.style.setProperty('--native-terminal-occlusion-left','%gpx');"
        "document.documentElement?.style.setProperty('--native-terminal-occlusion-right','%gpx');",
        (double)left, (double)right, (double)occlusions.left, (double)occlusions.right];
    if (!documentReady && [source isEqual:objc_getAssociatedObject(web, &terminalSideInsets)]) return;
    objc_setAssociatedObject(web, &terminalSideInsets, source, OBJC_ASSOCIATION_RETAIN_NONATOMIC);
    [web evaluateJavaScript:source completionHandler:nil];
}

static void moomux_watch_terminal_side_insets(Class subclass, Class base, SEL selector) {
    Method method = class_getInstanceMethod(base, selector);
    IMP original = method_getImplementation(method);
    IMP override = imp_implementationWithBlock(^(WKWebView *view) {
        ((void (*)(id, SEL))original)(view, selector);
        moomux_update_terminal_side_insets(view, NO);
    });
    class_addMethod(subclass, selector, override, method_getTypeEncoding(method));
}

static UIResponder *moomux_first_responder(UIView *view) {
    if (view.isFirstResponder) return view;
    for (UIView *child in view.subviews) {
        UIResponder *responder = moomux_first_responder(child);
        if (responder) return responder;
    }
    return nil;
}

static void moomux_restore_attachment_focus(WKWebView *web, WKFrameInfo *frame, NSString *token) {
    __weak WKWebView *weakWeb = web;
    void (^restore)(void) = ^{
        WKWebView *view = weakWeb;
        NSURL *url = view.URL;
        if (!view.window || ![url.scheme isEqual:@"tauri"] || ![url.host isEqual:@"localhost"] ||
            url.port != nil) return;
        // Like Browser Done, call into the page with WebKit's user gesture so
        // restoring DOM focus can also reopen the software keyboard.
        [view callAsyncJavaScript:
            @"window.dispatchEvent(new CustomEvent('moomux-attachment-focus', {detail: token}));"
            arguments:@{@"token": token} inFrame:frame inContentWorld:WKContentWorld.pageWorld
            completionHandler:nil];
    };
    dispatch_async(dispatch_get_main_queue(), ^{
        // WebKit can deliver cancel/change while UIKit is still dismissing
        // the picker. Reopen the keyboard after that transition finishes.
        UIViewController *presenter = weakWeb.window.rootViewController;
        while (presenter.presentedViewController) {
            UIViewController *presented = presenter.presentedViewController;
            id<UIViewControllerTransitionCoordinator> transition = presented.transitionCoordinator;
            if (presented.isBeingDismissed && [transition animateAlongsideTransition:nil
                completion:^(id<UIViewControllerTransitionCoordinatorContext> context) {
                    restore();
                }]) return;
            presenter = presented;
        }
        restore();
    });
}

@interface MoomuxTerminalAccessory : NSObject <WKScriptMessageHandler>
@end

@implementation MoomuxTerminalAccessory
- (void)userContentController:(WKUserContentController *)controller didReceiveScriptMessage:(WKScriptMessage *)message {
    WKWebView *web = message.webView;
    if (!web || !message.frameInfo.isMainFrame) return;
    if ([message.body isEqual:@"safeAreaReady"]) {
        moomux_update_terminal_side_insets(web, YES);
        return;
    }
    if ([message.body isKindOfClass:NSDictionary.class]) {
        WKFrameInfo *frame = message.frameInfo;
        WKSecurityOrigin *origin = frame.securityOrigin;
        if (![origin.protocol isEqual:@"tauri"] || ![origin.host isEqual:@"localhost"] ||
            origin.port != 0) return;
        id token = message.body[@"restoreAttachmentFocus"];
        if (![token isKindOfClass:NSString.class] || [token length] == 0 || [token length] > 128) return;
        moomux_restore_attachment_focus(web, frame, token);
        return;
    }
    if (![message.body isKindOfClass:NSNumber.class]) return;
    NSNumber *active = message.body;
    if ([objc_getAssociatedObject(web, &terminalInputActive) boolValue] == active.boolValue) return;
    objc_setAssociatedObject(web, &terminalInputActive, active, OBJC_ASSOCIATION_RETAIN_NONATOMIC);
    [moomux_first_responder(web) reloadInputViews];
}
@end

static void moomux_use_terminal_accessory(WKWebView *web) {
    Class base = object_getClass(web);
    SEL selector = @selector(inputAccessoryView);
    Method method = class_getInstanceMethod(base, selector);
    if (!method) return;
    Class subclass = objc_allocateClassPair(base, "MoomuxPhoneWebView", 0);
    if (!subclass) return;
    IMP original = method_getImplementation(method);
    IMP override = imp_implementationWithBlock(^UIView *(WKWebView *view) {
        return [objc_getAssociatedObject(view, &terminalInputActive) boolValue]
            ? nil : ((UIView *(*)(id, SEL))original)(view, selector);
    });
    class_addMethod(subclass, selector, override, method_getTypeEncoding(method));
    moomux_watch_terminal_side_insets(subclass, base, @selector(layoutSubviews));
    moomux_watch_terminal_side_insets(subclass, base, @selector(safeAreaInsetsDidChange));
    if (@available(iOS 27.1, *)) {
        // UIKit invalidates constraints when reserved regions read here change.
        moomux_watch_terminal_side_insets(subclass, base, @selector(updateConstraints));
    }
    objc_registerClassPair(subclass);
    object_setClass(web, subclass);
    if (@available(iOS 27.1, *)) [web setNeedsUpdateConstraints];

    WKUserContentController *content = web.configuration.userContentController;
    [content addScriptMessageHandler:[MoomuxTerminalAccessory new] name:@"moomuxTerminalAccessory"];
    NSString *source = @"(() => {"
        "if (window.moomuxTerminalFocusInstalled) return;"
        "window.moomuxTerminalFocusInstalled = true;"
        "const reportTerminalFocus = () => {"
        "const terminal = document.activeElement?.classList.contains('xterm-helper-textarea') === true;"
        "window.webkit.messageHandlers.moomuxTerminalAccessory.postMessage(terminal);"
        "};"
        "document.addEventListener('focusin', reportTerminalFocus);"
        "document.addEventListener('focusout', () => queueMicrotask(reportTerminalFocus));"
        "reportTerminalFocus();"
        "const reportSafeAreaReady = () => window.webkit.messageHandlers.moomuxTerminalAccessory.postMessage('safeAreaReady');"
        "if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', reportSafeAreaReady, {once: true});"
        "else reportSafeAreaReady();"
        "})();";
    [content addUserScript:[[WKUserScript alloc] initWithSource:source
        injectionTime:WKUserScriptInjectionTimeAtDocumentStart forMainFrameOnly:YES]];
    // Tauri may have started the first document before setup reached WebKit.
    [web evaluateJavaScript:source completionHandler:nil];
}

// A discrete fallback: observe only the empty six-point gutter. Never
// cancel delivery to WebKit, and let its own interactive pans win first.
@interface MoomuxTerminalBack : UIGestureRecognizer <UIGestureRecognizerDelegate>
@end

@implementation MoomuxTerminalBack {
    CGPoint _start;
    CGFloat _lastX, _minY, _maxY;
}
- (void)touchesBegan:(NSSet<UITouch *> *)touches withEvent:(UIEvent *)event {
    UITouch *touch = touches.anyObject;
    CGPoint p = [touch locationInView:self.view];
    if (event.allTouches.count != 1 || touch.type != UITouchTypeDirect || p.x > 6 || p.x < 0 ||
        ![(WKWebView *)self.view canGoBack]) {
        self.state = UIGestureRecognizerStateFailed;
        return;
    }
    _start = p;
    _lastX = p.x;
    _minY = _maxY = p.y;
}
- (void)touchesMoved:(NSSet<UITouch *> *)touches withEvent:(UIEvent *)event {
    CGPoint p = [touches.anyObject locationInView:self.view];
    _minY = MIN(_minY, p.y);
    _maxY = MAX(_maxY, p.y);
    if (_maxY - _minY > 32 || p.x < _lastX - 16) self.state = UIGestureRecognizerStateFailed;
    _lastX = MAX(_lastX, p.x);
}
- (void)touchesEnded:(NSSet<UITouch *> *)touches withEvent:(UIEvent *)event {
    CGPoint p = [touches.anyObject locationInView:self.view];
    BOOL complete = p.x - _start.x >= 96 && p.x >= _lastX - 16 &&
        MAX(_maxY, p.y) - MIN(_minY, p.y) <= 32;
    self.state = complete ? UIGestureRecognizerStateRecognized : UIGestureRecognizerStateFailed;
}
- (void)touchesCancelled:(NSSet<UITouch *> *)touches withEvent:(UIEvent *)event {
    self.state = UIGestureRecognizerStateFailed;
}
- (BOOL)gestureRecognizer:(UIGestureRecognizer *)gesture shouldRecognizeSimultaneouslyWithGestureRecognizer:(UIGestureRecognizer *)other {
    return YES;
}
- (void)complete {
    [(WKWebView *)self.view evaluateJavaScript:@"window.dispatchEvent(new Event('moomux-terminal-edge-back'))"
                             completionHandler:nil];
}
@end

void moomux_enable_phone_navigation(void *webview) {
    WKWebView *web = (__bridge WKWebView *)webview;
    web.allowsBackForwardNavigationGestures = YES;
    if (web.traitCollection.userInterfaceIdiom != UIUserInterfaceIdiomPhone) return;
    moomux_use_terminal_accessory(web);
    MoomuxTerminalBack *back = [MoomuxTerminalBack new];
    [back addTarget:back action:@selector(complete)];
    back.delegate = back;
    back.cancelsTouchesInView = NO;
    back.delaysTouchesBegan = NO;
    back.delaysTouchesEnded = NO;
    for (UIGestureRecognizer *system in web.gestureRecognizers) {
        if ([system isKindOfClass:UIPanGestureRecognizer.class]) [back requireGestureRecognizerToFail:system];
    }
    [web addGestureRecognizer:back];
}
