#import <WebKit/WebKit.h>
#import <UIKit/UIApplication.h>
#import <UIKit/UIGestureRecognizerSubclass.h>
#import <UIKit/UIViewController.h>
#import <UIKit/UIWindowScene.h>
#import <objc/runtime.h>

// WebKit asks WKWebView for its form navigation strip. Keep that strip for
// forms, but let the pane's own accessory sit directly above the keyboard.
// The chat has no fields to step through, and taps on it hide the keyboard,
// so its message box gets no strip either.
static char terminalInputActive;
static char terminalSideInsets;
static char terminalCursorFocus;
static char terminalCursorDrag;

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

static WKWebView *moomux_cursor_webview(UIView *view) {
    for (UIView *parent = view.superview; parent; parent = parent.superview) {
        if ([parent isKindOfClass:WKWebView.class]) return (WKWebView *)parent;
    }
    return nil;
}

static NSString *moomux_cursor_focus(UIView<UITextInput> *input, WKWebView *web) {
    NSURL *url = web.URL;
    if (!input.isFirstResponder || !web.window || ![url.scheme isEqual:@"tauri"] ||
        ![url.host isEqual:@"localhost"] || url.port != nil) return nil;
    return objc_getAssociatedObject(web, &terminalCursorFocus);
}

static void moomux_cursor_event(WKWebView *web, NSString *token, NSString *phase, CGPoint point) {
    if (!isfinite(point.x) || !isfinite(point.y)) return;
    NSDictionary *detail = @{@"token": token, @"phase": phase, @"x": @(point.x), @"y": @(point.y)};
    NSData *data = [NSJSONSerialization dataWithJSONObject:detail options:0 error:nil];
    if (!data) return;
    NSString *json = [[NSString alloc] initWithData:data encoding:NSUTF8StringEncoding];
    NSString *source = [NSString stringWithFormat:
        @"if (location.protocol === 'tauri:' && location.host === 'localhost') "
         "window.dispatchEvent(new CustomEvent('moomux-terminal-cursor', {detail: %@}));", json];
    [web evaluateJavaScript:source completionHandler:nil];
}

// WKWebView has no public setter for its text input responder. Discover it
// through UITextInput instead of depending on WebKit class names or methods.
// Only this web view's responder gets the optional UIKit callbacks.
static void moomux_install_cursor_input(UIView *view) {
    if (![view conformsToProtocol:@protocol(UITextInput)]) return;
    Class base = object_getClass(view);
    NSString *baseName = NSStringFromClass(base);
    if ([baseName hasPrefix:@"MoomuxTerminalCursor_"]) return;
    NSString *name = [@"MoomuxTerminalCursor_" stringByAppendingString:baseName];
    Class subclass = NSClassFromString(name);
    if (!subclass) {
        SEL caret = @selector(caretRectForPosition:);
        Method caretMethod = class_getInstanceMethod(base, caret);
        if (!caretMethod) return;
        subclass = objc_allocateClassPair(base, name.UTF8String, 0);
        if (!subclass) return;
        SEL begin = @selector(beginFloatingCursorAtPoint:), move = @selector(updateFloatingCursorAtPoint:);
        SEL end = @selector(endFloatingCursor);
        IMP originalBegin = method_getImplementation(class_getInstanceMethod(base, begin));
        IMP originalMove = method_getImplementation(class_getInstanceMethod(base, move));
        IMP originalEnd = method_getImplementation(class_getInstanceMethod(base, end));
        IMP originalCaret = method_getImplementation(caretMethod);
        SEL responds = @selector(respondsToSelector:);
        Method respondsMethod = class_getInstanceMethod(base, responds);
        IMP originalResponds = method_getImplementation(respondsMethod);
        Protocol *protocol = @protocol(UITextInput);
        class_addMethod(subclass, responds, imp_implementationWithBlock(^BOOL(UIView<UITextInput> *input, SEL selector) {
            if (selector == begin || selector == move || selector == end) {
                if (objc_getAssociatedObject(input, &terminalCursorDrag) ||
                    (moomux_cursor_focus(input, moomux_cursor_webview(input)) && !input.markedTextRange)) return YES;
                if (selector == begin) return originalBegin != NULL;
                if (selector == move) return originalMove != NULL;
                return originalEnd != NULL;
            }
            return ((BOOL (*)(id, SEL, SEL))originalResponds)(input, responds, selector);
        }), method_getTypeEncoding(respondsMethod));
        class_addMethod(subclass, begin, imp_implementationWithBlock(^(UIView<UITextInput> *input, CGPoint point) {
            WKWebView *web = moomux_cursor_webview(input);
            NSString *token = moomux_cursor_focus(input, web);
            if (token && input.markedTextRange) token = nil;
            objc_setAssociatedObject(input, &terminalCursorDrag, token, OBJC_ASSOCIATION_COPY_NONATOMIC);
            if (token) moomux_cursor_event(web, token, @"begin", [input convertPoint:point toView:web]);
            else if (originalBegin) ((void (*)(id, SEL, CGPoint))originalBegin)(input, begin, point);
        }), protocol_getMethodDescription(protocol, begin, NO, YES).types);
        class_addMethod(subclass, move, imp_implementationWithBlock(^(UIView<UITextInput> *input, CGPoint point) {
            NSString *token = objc_getAssociatedObject(input, &terminalCursorDrag);
            if (token) {
                WKWebView *web = moomux_cursor_webview(input);
                if ([token isEqual:moomux_cursor_focus(input, web)]) {
                    moomux_cursor_event(web, token, @"move", [input convertPoint:point toView:web]);
                }
            } else if (originalMove) ((void (*)(id, SEL, CGPoint))originalMove)(input, move, point);
        }), protocol_getMethodDescription(protocol, move, NO, YES).types);
        class_addMethod(subclass, end, imp_implementationWithBlock(^(UIView<UITextInput> *input) {
            NSString *token = objc_getAssociatedObject(input, &terminalCursorDrag);
            objc_setAssociatedObject(input, &terminalCursorDrag, nil, OBJC_ASSOCIATION_COPY_NONATOMIC);
            if (token) {
                WKWebView *web = moomux_cursor_webview(input);
                if ([token isEqual:moomux_cursor_focus(input, web)]) moomux_cursor_event(web, token, @"end", CGPointZero);
            } else if (originalEnd) ((void (*)(id, SEL))originalEnd)(input, end);
        }), protocol_getMethodDescription(protocol, end, NO, YES).types);
        class_addMethod(subclass, caret, imp_implementationWithBlock(^CGRect(UIView<UITextInput> *input, UITextPosition *position) {
            CGRect rect = ((CGRect (*)(id, SEL, id))originalCaret)(input, caret, position);
            NSString *token = objc_getAssociatedObject(input, &terminalCursorDrag);
            WKWebView *web = token ? moomux_cursor_webview(input) : nil;
            if (![token isEqual:moomux_cursor_focus(input, web)]) return rect;
            // The helper textarea has one line. Let UIKit
            // move vertically for the duration of the drag.
            CGRect bounds = [input convertRect:web.bounds fromView:web];
            return CGRectMake(rect.origin.x, CGRectGetMinY(bounds), rect.size.width, CGRectGetHeight(bounds));
        }), method_getTypeEncoding(caretMethod));
        objc_registerClassPair(subclass);
    }
    object_setClass(view, subclass);
}

static void moomux_prepare_cursor_input(UIView *view) {
    moomux_install_cursor_input(view);
    for (UIView *child in view.subviews) moomux_prepare_cursor_input(child);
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
    NSString *cursorToken = nil;
    NSNumber *active;
    if ([message.body isKindOfClass:NSDictionary.class]) {
        WKFrameInfo *frame = message.frameInfo;
        WKSecurityOrigin *origin = frame.securityOrigin;
        if (![origin.protocol isEqual:@"tauri"] || ![origin.host isEqual:@"localhost"] ||
            origin.port != 0) return;
        id attachment = message.body[@"restoreAttachmentFocus"];
        if ([attachment isKindOfClass:NSString.class] && [attachment length] > 0 && [attachment length] <= 128) {
            moomux_restore_attachment_focus(web, frame, attachment);
            return;
        }
        id token = message.body[@"terminalCursor"];
        if (![token isKindOfClass:NSString.class] || [token length] == 0 || [token length] > 128) return;
        cursorToken = token;
        active = @YES;
    } else {
        if (![message.body isKindOfClass:NSNumber.class]) return;
        active = message.body;
    }
    objc_setAssociatedObject(web, &terminalCursorFocus, cursorToken, OBJC_ASSOCIATION_COPY_NONATOMIC);
    UIResponder *responder = moomux_first_responder(web);
    if (cursorToken && [responder isKindOfClass:UIView.class]) moomux_install_cursor_input((UIView *)responder);
    if ([objc_getAssociatedObject(web, &terminalInputActive) boolValue] == active.boolValue) return;
    objc_setAssociatedObject(web, &terminalInputActive, active, OBJC_ASSOCIATION_RETAIN_NONATOMIC);
    [responder reloadInputViews];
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
    moomux_prepare_cursor_input(web.scrollView);
    if (@available(iOS 27.1, *)) [web setNeedsUpdateConstraints];

    WKUserContentController *content = web.configuration.userContentController;
    [content addScriptMessageHandler:[MoomuxTerminalAccessory new] name:@"moomuxTerminalAccessory"];
    NSString *source = @"(() => {"
        "if (window.moomuxTerminalFocusInstalled) return;"
        "window.moomuxTerminalFocusInstalled = true;"
        "const reportTerminalFocus = () => {"
        "const active = document.activeElement;"
        "const terminal = active?.classList.contains('xterm-helper-textarea') === true;"
        "const token = terminal && active.dataset.terminalCursor;"
        "const bare = terminal || active?.closest('#chat') != null;"
        "window.webkit.messageHandlers.moomuxTerminalAccessory.postMessage(token ? {terminalCursor: token} : bare);"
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

// The page itself never scrolls; only inner panes do, and WebKit gives their
// scroll views scrollsToTop = NO. UIKit offers a status-bar tap only to a
// scroll view under the tap that is not at its top. This one sits above the
// web view, passes every touch through, and forwards the tap to the page.
@interface MoomuxStatusBarTap : UIScrollView <UIScrollViewDelegate>
@property (nonatomic, weak) WKWebView *web;
@end

@implementation MoomuxStatusBarTap
- (UIView *)hitTest:(CGPoint)point withEvent:(UIEvent *)event {
    return nil;
}
- (BOOL)scrollViewShouldScrollToTop:(UIScrollView *)scrollView {
    [self.web evaluateJavaScript:@"window.dispatchEvent(new Event('statusbartap'))" completionHandler:nil];
    return NO;
}
@end

static void moomux_install_status_bar_tap(WKWebView *web) {
    UIView *parent = web.superview;
    if (!parent) return;
    web.scrollView.scrollsToTop = NO;
    MoomuxStatusBarTap *tap = [[MoomuxStatusBarTap alloc] initWithFrame:web.frame];
    tap.web = web;
    tap.delegate = tap;
    tap.autoresizingMask = UIViewAutoresizingFlexibleWidth | UIViewAutoresizingFlexibleHeight;
    tap.accessibilityElementsHidden = YES;
    tap.contentSize = CGSizeMake(1, 100000);
    tap.contentOffset = CGPointMake(0, 1);
    [parent insertSubview:tap aboveSubview:web];
}

extern void moomux_register_phone_page(void *webview);

// The web view, status bar and keyboard follow the window's appearance.
void moomux_set_appearance(int32_t style) {
    dispatch_async(dispatch_get_main_queue(), ^{
        for (UIScene *scene in UIApplication.sharedApplication.connectedScenes) {
            if (![scene isKindOfClass:UIWindowScene.class]) continue;
            for (UIWindow *window in ((UIWindowScene *)scene).windows) {
                window.overrideUserInterfaceStyle = (UIUserInterfaceStyle)style;
            }
        }
    });
}

void moomux_enable_phone_navigation(void *webview) {
    WKWebView *web = (__bridge WKWebView *)webview;
    web.allowsBackForwardNavigationGestures = YES;
    if (web.traitCollection.userInterfaceIdiom == UIUserInterfaceIdiomPhone) {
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
    moomux_install_status_bar_tap(web);
    // Register after the accessory has installed its WKWebView subclass.
    moomux_register_phone_page(webview);
}
