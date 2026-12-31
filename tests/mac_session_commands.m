#import "../src-tauri/src/mac_session_menu.m"
#include <assert.h>

// The window is never ordered onscreen; key equivalents go to a detached menu.
@interface FixtureWindow : NSWindow
@property BOOL keyForTest;
@end
@implementation FixtureWindow
- (BOOL)isKeyWindow { return self.keyForTest; }
@end

@interface FixtureWebView : WKWebView
@property(nonatomic, copy) NSDictionary *lastArguments;
@end
@implementation FixtureWebView
- (void)callAsyncJavaScript:(NSString *)script arguments:(NSDictionary *)arguments
    inFrame:(WKFrameInfo *)frame inContentWorld:(WKContentWorld *)world
    completionHandler:(void (^)(id, NSError *))completion {
    assert([script containsString:@"moomuxSessionCommand"]);
    self.lastArguments = arguments;
}
@end

static NSEvent *keyDown(NSString *character, unsigned short code, NSEventModifierFlags extra, NSTimeInterval time, BOOL repeat) {
    return [NSEvent keyEventWithType:NSEventTypeKeyDown location:NSZeroPoint
        modifierFlags:NSEventModifierFlagCommand | extra timestamp:time windowNumber:0 context:nil
        characters:character charactersIgnoringModifiers:character isARepeat:repeat keyCode:code];
}
static NSEvent *shortcut(NSString *character, unsigned short code, NSEventModifierFlags extra) {
    return keyDown(character, code, extra, 1, NO);
}

static void testSettingsAndDiff(void) {
    FixtureWindow *window = [[FixtureWindow alloc] initWithContentRect:NSMakeRect(0, 0, 500, 300)
        styleMask:NSWindowStyleMaskTitled backing:NSBackingStoreBuffered defer:YES];
    FixtureWebView *web = [[FixtureWebView alloc] initWithFrame:NSMakeRect(0, 0, 500, 300)
        configuration:[WKWebViewConfiguration new]];
    [window.contentView addSubview:web];
    assert([window makeFirstResponder:web]);
    MoomuxSessionCommands *commands = [MoomuxSessionCommands new];
    commands.web = web;
    NSMenu *main = [[NSMenu alloc] initWithTitle:@""];
    NSMenu *app = [[NSMenu alloc] initWithTitle:@"Moomux"];
    [main addItemWithTitle:@"Moomux" action:nil keyEquivalent:@""].submenu = app;
    [main addItemWithTitle:@"Help" action:nil keyEquivalent:@""].submenu = [[NSMenu alloc] initWithTitle:@"Help"];
    [app addItemWithTitle:@"About Moomux" action:nil keyEquivalent:@""];
    [app addItem:NSMenuItem.separatorItem];
    NSMenuItem *hide = [app addItemWithTitle:@"Hide Moomux" action:@selector(hide:) keyEquivalent:@"h"];
    [commands installMenus:main];
    [commands installMenus:main];
    NSMenuItem *settings = [app itemWithTitle:@"Settings…"];
    NSMenu *session = [main itemWithTitle:@"Session"].submenu;
    NSMenuItem *changes = [session itemWithTitle:@"Show Changes"];
    NSMenuItem *diff = [session itemWithTitle:@"Open in Diff Tool"];
    assert(settings && [app indexOfItem:settings] == 2 && app.numberOfItems == 6);
    assert([settings.keyEquivalent isEqual:@","] && settings.keyEquivalentModifierMask == NSEventModifierFlagCommand);
    assert([changes.keyEquivalent isEqual:@"d"] && changes.keyEquivalentModifierMask == NSEventModifierFlagCommand);
    assert(!diff.keyEquivalent.length);
    commands.state = @{@"revision":@"offline", @"actions":@{@"settings":@YES}};
    [app update];
    assert(!settings.enabled);
    window.keyForTest = YES;
    [app update];
    [session update];
    assert(settings.enabled && !diff.enabled);
    assert([main performKeyEquivalent:shortcut(@",", 43, 0)]);
    assert(([web.lastArguments isEqual:@{@"command":@"settings", @"revision":@"offline"}]));
    [main performKeyEquivalent:shortcut(@"d", 2, 0)];
    assert([web.lastArguments[@"command"] isEqual:@"settings"]);
    assert(![commands consumeQuit:shortcut(@"q", 12, 0)]);
    commands.state = @{@"changesOpen":@YES};
    assert(![commands consumeQuit:shortcut(@"q", 12, NSEventModifierFlagShift)]);
    assert([commands consumeQuit:shortcut(@"q", 12, 0)]);
    assert([commands consumeQuit:keyDown(@"q", 12, 0, 2, YES)]);
    assert([commands consumeQuit:keyDown(@"q", 12, 0, 4.5, NO)]);
    assert(![commands consumeQuit:keyDown(@"q", 12, 0, 5, NO)]);
    commands.state = @{@"revision":@"builtin", @"actions":@{@"settings":@YES, @"diff":@YES, @"changes":@YES}};
    [session update];
    assert([main performKeyEquivalent:shortcut(@"d", 2, 0)]);
    assert([web.lastArguments[@"command"] isEqual:@"changes"]);
    commands.state = @{@"revision":@"local", @"externalDiff":@YES, @"actions":@{@"settings":@YES, @"diff":@YES, @"changes":@YES}};
    [commands installMenus:main];
    [session update];
    assert([session indexOfItem:changes] < [session indexOfItem:diff]);
    assert(changes.enabled && !changes.keyEquivalent.length);
    assert([diff.keyEquivalent isEqual:@"d"]);
    [main performKeyEquivalent:shortcut(@"D", 2, NSEventModifierFlagShift)];
    assert([web.lastArguments[@"command"] isEqual:@"changes"]);
    assert([main performKeyEquivalent:shortcut(@"d", 2, 0)]);
    assert([web.lastArguments[@"command"] isEqual:@"diff"]);
    commands.state = @{@"revision":@"chat", @"actions":@{@"find":@"chat"}};
    [session update];
    assert([session itemWithTitle:@"Find in Chat…"].enabled);
    assert([main performKeyEquivalent:shortcut(@"f", 3, 0)]);
    assert(([web.lastArguments isEqual:@{@"command":@"find", @"revision":@"chat"}]));
    commands.state = @{@"revision":@"sidebar", @"actions":@{@"find":@YES, @"diff":@YES}};
    [session update];
    assert([session itemWithTitle:@"Find Session…"].enabled);
    assert([window makeFirstResponder:nil]);
    web.lastArguments = nil;
    [session update];
    assert(!diff.enabled);
    [main performKeyEquivalent:shortcut(@"d", 2, 0)];
    assert(!web.lastArguments);

    assert([window makeFirstResponder:web]);
    NSMenu *file = [main itemWithTitle:@"File"].submenu;
    NSMenu *view = [main itemWithTitle:@"View"].submenu;
    assert(file.numberOfItems == 1);
    assert(view.numberOfItems == 10);
    commands.state = @{@"revision":@"keyboard", @"actions":@{
        @"new":@YES, @"refresh":@YES, @"show-archived":@"on", @"group":@"project", @"sidebar":@YES,
        @"attach":@YES, @"detach":@YES, @"info":@YES, @"zoom-in":@YES, @"zoom-out":@YES, @"zoom-reset":@YES}};
    [file update];
    [view update];
    [session update];
    assert([hide.keyEquivalent isEqual:@"h"]);
    assert([view itemWithTitle:@"Show Archived"].state == NSControlStateValueOn);
    assert([view itemWithTitle:@"Group by Project"].enabled);
    NSArray *bindings = @[
        @[@"new", @"n", @45, @0],
        @[@"refresh", @"r", @15, @0],
        @[@"show-archived", @"A", @0, @(NSEventModifierFlagShift)],
        @[@"group", @"F", @3, @(NSEventModifierFlagShift)],
        @[@"sidebar", @"s", @1, @(NSEventModifierFlagControl)],
        @[@"attach", @"\r", @36, @0],
        @[@"detach", @"D", @2, @(NSEventModifierFlagShift)],
        @[@"info", @"i", @34, @0],
        @[@"zoom-in", @"=", @24, @0],
        @[@"zoom-in", @"+", @24, @(NSEventModifierFlagShift)],
        @[@"zoom-out", @"-", @27, @0],
        @[@"zoom-reset", @"0", @29, @0],
    ];
    for (NSArray *binding in bindings) {
        web.lastArguments = nil;
        assert([main performKeyEquivalent:shortcut(binding[1], [binding[2] unsignedShortValue], [binding[3] unsignedIntegerValue])]);
        assert([web.lastArguments[@"command"] isEqual:binding[0]]);
    }
    commands.state = @{@"revision":@"changes", @"actions":@{@"diff-file-previous":@YES, @"diff-file-next":@YES,
        @"zoom-in":@YES, @"zoom-out":@YES, @"zoom-reset":@YES}};
    [commands installMenus:main];
    [session update];
    [view update];
    assert([hide.keyEquivalent isEqual:@""]);
    assert([main performKeyEquivalent:shortcut(@"h", 4, 0)]);
    assert([web.lastArguments[@"command"] isEqual:@"diff-file-previous"]);
    assert([main performKeyEquivalent:shortcut(@"l", 37, 0)]);
    assert([web.lastArguments[@"command"] isEqual:@"diff-file-next"]);
    assert([view itemWithTitle:@"Increase Diff Text Size"].enabled);
    assert([view itemWithTitle:@"Increase Terminal Text Size (+)"].hidden);
    assert([main performKeyEquivalent:shortcut(@"=", 24, 0)]);
    assert([web.lastArguments[@"command"] isEqual:@"zoom-in"]);
    commands.state = @{@"revision":@"closed", @"actions":@{}};
    [commands installMenus:main];
    [view update];
    assert([hide.keyEquivalent isEqual:@"h"]);
    assert([view itemWithTitle:@"Increase Terminal Text Size"]);
}

@interface IsolatedSessionCommands : MoomuxSessionCommands
@property BOOL hasResponder;
@property BOOL mergeInstalled;
@end
@implementation IsolatedSessionCommands
- (BOOL)ownsResponder { return self.hasResponder; }
- (BOOL)hasHandler:(NSURL *)url { return self.mergeInstalled; }
@end

int main(void) {
    @autoreleasepool {
        [NSApplication.sharedApplication setActivationPolicy:NSApplicationActivationPolicyProhibited];
        testSettingsAndDiff();
        IsolatedSessionCommands *commands = [IsolatedSessionCommands new];
        NSMenu *menu = [commands sessionMenu];
        assert([menu.title isEqual:@"Session"]);
        NSMutableArray *commandsInOrder = [NSMutableArray new];
        for (NSMenuItem *item in menu.itemArray) {
            if (item.isSeparatorItem) continue;
            assert(item.target == commands && item.action == @selector(runCommand:));
            [commandsInOrder addObject:item.representedObject];
        }
        assert(([commandsInOrder isEqual:@[@"next",@"previous",@"collapse",@"find",@"select-sessions",@"refresh",
                                             @"attach",@"detach",@"info",@"terminal-actions",@"review",@"changes",@"diff",@"edit",@"tags",
                                              @"merge",@"pin",@"protect",@"archive",@"up",@"down",@"kill",@"delete",@"select-finished",
                                              @"diff-file-previous",@"diff-file-next"]]));
        NSMenuItem *edit = [menu itemWithTitle:@"Edit Session…"], *tags = [menu itemWithTitle:@"Tags…"];
        assert([edit.title isEqual:@"Edit Session…"] && [edit.keyEquivalent isEqual:@"R"]);
        assert(edit.keyEquivalentModifierMask == (NSEventModifierFlagCommand | NSEventModifierFlagShift));
        assert([tags.title isEqual:@"Tags…"] && [tags.keyEquivalent isEqual:@"t"]);
        assert(tags.keyEquivalentModifierMask == NSEventModifierFlagCommand);
        assert([edit.representedObject isEqual:@"edit"] && [tags.representedObject isEqual:@"tags"]);
        commands.hasResponder = YES;
        [menu update];
        assert(!edit.enabled && !tags.enabled);
        commands.state = @{@"id":@"parked-fixture", @"actions":@{@"edit":@YES, @"tags":@YES, @"pin":@"off",
            @"archive":@"off", @"protect":@"off", @"next":@"second", @"delete":@YES,
            @"merge":@[@"https://github.com/team/repo/issues/1",@"https://linear.app/demo/issue/APP-34"]}};
        [menu update];
        assert(edit.enabled && tags.enabled);
        assert([menu itemWithTitle:@"Unpin"].enabled && [menu itemWithTitle:@"Unarchive"].enabled);
        assert([menu itemWithTitle:@"Unprotect"].enabled && ![menu itemWithTitle:@"Select Merged or Closed"].enabled);
        assert([menu itemWithTitle:@"Delete Session…"].enabled && ![menu itemWithTitle:@"Kill tmux"].enabled);
        assert(![menu itemWithTitle:@"Open in MergeRight"].enabled);
        commands.mergeInstalled = YES;
        [menu update];
        assert([menu itemWithTitle:@"Open in MergeRight"].enabled);
        assert([[commands mergeDestination].absoluteString containsString:@"linear.app"]);
        assert([[menu itemWithTitle:@"Next Session"].keyEquivalent isEqual:@"\uF701"]);
        assert([menu itemWithTitle:@"Move Up"].keyEquivalentModifierMask == (NSEventModifierFlagControl | NSEventModifierFlagCommand));
        commands.hasResponder = NO;
        [menu update];
        assert(!edit.enabled && !tags.enabled);
        puts("Detached Session NSMenu: titles, key equivalents, destinations and selection/responder validation passed.");
    }
}
