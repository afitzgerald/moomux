#import <WebKit/WebKit.h>
#import "inspector_routing.h"

@interface MoomuxSessionCommands : NSObject <WKScriptMessageHandler, NSMenuItemValidation>
@property(nonatomic, weak) WKWebView *web;
@property(nonatomic, copy) NSDictionary *state;
@property(nonatomic, weak) NSMenuItem *hideItem;
@property(nonatomic, copy) NSString *hideKey;
@property(nonatomic, strong) id quitMonitor;
@property(nonatomic) NSTimeInterval quitDeadline;
@end

@implementation MoomuxSessionCommands
- (void)dealloc {
    if (_quitMonitor) [NSEvent removeMonitor:_quitMonitor];
}
// AppKit handles Quit before a keydown can reach WKWebView. Pass the second
// press through to the original menu item, preserving the app's quit path.
- (BOOL)consumeQuit:(NSEvent *)event {
    NSEventModifierFlags modifiers = event.modifierFlags & (NSEventModifierFlagCommand |
        NSEventModifierFlagShift | NSEventModifierFlagControl | NSEventModifierFlagOption);
    if (![self.state[@"changesOpen"] isEqual:@YES] || !self.web.window.isKeyWindow ||
        modifiers != NSEventModifierFlagCommand || ![event.charactersIgnoringModifiers.lowercaseString isEqual:@"q"]) return NO;
    if (event.isARepeat) return YES;
    if (self.quitDeadline > event.timestamp) {
        self.quitDeadline = 0;
        return NO;
    }
    self.quitDeadline = event.timestamp + 3;
    [self.web evaluateJavaScript:@"window.dispatchEvent(new Event('moomux-confirm-quit'))" completionHandler:nil];
    return YES;
}
- (BOOL)ownsResponder {
    NSWindow *window = self.web.window;
    NSResponder *responder = window.firstResponder;
    return window.isKeyWindow && !window.attachedSheet && !NSApp.modalWindow &&
        [responder isKindOfClass:NSView.class] && [(NSView *)responder isDescendantOf:self.web] &&
        (![responder respondsToSelector:@selector(hasMarkedText)] || ![(id<NSTextInputClient>)responder hasMarkedText]);
}
- (BOOL)validateMenuItem:(NSMenuItem *)sender {
    if (sender.action == @selector(showReleaseHistory:)) {
        return self.web.window.isKeyWindow && !self.web.window.attachedSheet && !NSApp.modalWindow;
    }
    NSString *command = sender.representedObject;
    BOOL webFocused = [self ownsResponder];
    id value = webFocused ? self.state[@"actions"][command] : nil;
    if ([command isEqual:@"find"]) sender.title = [value isEqual:@"chat"] ? @"Find in Chat…" : @"Find Session…";
    if ([command isEqual:@"select-sessions"]) sender.title = [value isEqual:@"finish"] ? @"Finish Selecting Sessions" : @"Select Sessions";
    if ([command isEqual:@"group"]) sender.title = [value isEqual:@"project"] ? @"Group by Project" : @"Group by Folder";
    if ([command isEqual:@"show-archived"]) sender.state = [value isEqual:@"on"] ? NSControlStateValueOn : NSControlStateValueOff;
    if ([command isEqual:@"pin"]) sender.title = [value isEqual:@"off"] ? @"Unpin" : @"Pin to Top";
    if ([command isEqual:@"protect"]) sender.title = [value isEqual:@"off"] ? @"Unprotect" : @"Protect from Deletion";
    if ([command isEqual:@"archive"]) sender.title = [value isEqual:@"off"] ? @"Unarchive" : @"Archive";
    NSString *zoomSurface = self.state[@"actions"][@"diff-file-previous"] ? @"Diff" : @"Terminal";
    // The hidden "(+)" alternate keeps its own title.
    if ([command isEqual:@"zoom-in"] && !sender.hidden) sender.title = [NSString stringWithFormat:@"Increase %@ Text Size", zoomSurface];
    if ([command isEqual:@"zoom-out"]) sender.title = [NSString stringWithFormat:@"Decrease %@ Text Size", zoomSurface];
    if ([command isEqual:@"zoom-reset"]) sender.title = [NSString stringWithFormat:@"Reset %@ Text Size", zoomSurface];
    if (!value) return NO;
    return ![command isEqual:@"merge"] || (webFocused && [self mergeDestination] != nil);
}
- (void)showReleaseHistory:(NSMenuItem *)sender {
    if ([self validateMenuItem:sender]) {
        [self.web evaluateJavaScript:@"window.dispatchEvent(new Event('moomux-release-history'))" completionHandler:nil];
    }
}
- (NSURL *)mergeDestination {
    NSArray *tags = self.state[@"actions"][@"merge"];
    if (![tags isKindOfClass:NSArray.class]) return nil;
    for (NSString *tag in tags) {
        if (![tag isKindOfClass:NSString.class]) continue;
        NSURL *url = MoomuxMergeRightURL([NSURL URLWithString:tag]);
        if (url && [self hasHandler:url]) return url;
    }
    return nil;
}
- (BOOL)hasHandler:(NSURL *)url {
    return [NSWorkspace.sharedWorkspace URLForApplicationToOpenURL:url] != nil;
}
- (void)runCommand:(NSMenuItem *)sender {
    if (![self validateMenuItem:sender]) return;
    NSEvent *event = NSApp.currentEvent;
    if (event.type == NSEventTypeKeyDown && event.isARepeat) return;
    NSDictionary *state = self.state;
    NSString *command = sender.representedObject;
    [self.web callAsyncJavaScript:@"return window.moomuxSessionCommand?.(command, revision)"
        arguments:@{@"command":command, @"revision":state[@"revision"]}
        inFrame:nil inContentWorld:WKContentWorld.pageWorld completionHandler:^(id allowed, NSError *error) {
            if ([command isEqual:@"merge"] && !error && [allowed isEqual:@YES] && self.state == state && [self ownsResponder]) {
                NSURL *url = [self mergeDestination];
                if (url) [NSWorkspace.sharedWorkspace openURL:url];
            }
        }];
}
- (NSMenuItem *)addCommand:(NSString *)command title:(NSString *)title key:(NSString *)key
     modifiers:(NSEventModifierFlags)extra toMenu:(NSMenu *)menu {
    // AppKit matches printable equivalents against the shifted character.
    if (extra & NSEventModifierFlagShift) key = key.uppercaseString;
    NSMenuItem *item = [menu addItemWithTitle:title action:@selector(runCommand:) keyEquivalent:key];
    item.target = self;
    item.representedObject = command;
    item.keyEquivalentModifierMask = NSEventModifierFlagCommand | extra;
    return item;
}
- (NSMenu *)sessionMenu {
    NSMenu *menu = [[NSMenu alloc] initWithTitle:@"Session"];
    void (^add)(NSString *, NSString *, NSString *, NSEventModifierFlags) =
        ^(NSString *command, NSString *title, NSString *key, NSEventModifierFlags extra) {
            [self addCommand:command title:title key:key modifiers:extra toMenu:menu];
        };
    add(@"next", @"Next Session", @"\uF701", 0);
    add(@"previous", @"Previous Session", @"\uF700", 0);
    add(@"collapse", @"Collapse or Expand Project", @"", 0);
    [menu addItem:NSMenuItem.separatorItem];
    add(@"find", @"Find Session…", @"f", 0);
    add(@"select-sessions", @"Select Sessions", @"", 0);
    [menu addItem:NSMenuItem.separatorItem];
    add(@"refresh", @"Refresh", @"r", 0);
    add(@"attach", @"Attach", @"\r", 0);
    add(@"detach", @"Detach from tmux", @"d", NSEventModifierFlagShift);
    add(@"info", @"Session Info", @"i", 0);
    add(@"terminal-actions", @"Session Actions…", @"a", NSEventModifierFlagShift | NSEventModifierFlagOption);
    [menu addItem:NSMenuItem.separatorItem];
    add(@"review", @"Review in tmux", @"g", 0);
    add(@"changes", @"Show Changes", @"d", 0);
    add(@"diff", @"Open in Diff Tool", @"", 0);
    [menu addItem:NSMenuItem.separatorItem];
    add(@"edit", @"Edit Session…", @"r", NSEventModifierFlagShift);
    add(@"tags", @"Tags…", @"t", 0);
    add(@"merge", @"Open in MergeRight", @"", 0);
    add(@"pin", @"Pin to Top", @"", 0);
    add(@"protect", @"Protect from Deletion", @"", 0);
    add(@"archive", @"Archive", @"e", 0);
    [menu addItem:NSMenuItem.separatorItem];
    add(@"up", @"Move Up", @"\uF700", NSEventModifierFlagControl);
    add(@"down", @"Move Down", @"\uF701", NSEventModifierFlagControl);
    [menu addItem:NSMenuItem.separatorItem];
    add(@"kill", @"Kill tmux", @"k", NSEventModifierFlagShift);
    add(@"delete", @"Delete Session…", @"\b", 0);
    add(@"select-finished", @"Select Merged or Closed", @"", 0);
    [menu addItem:NSMenuItem.separatorItem];
    add(@"diff-file-previous", @"Previous Changed File", @"h", 0);
    add(@"diff-file-next", @"Next Changed File", @"l", 0);
    return menu;
}
- (NSMenu *)menuNamed:(NSString *)name inMenu:(NSMenu *)main {
    NSMenuItem *item = [main itemWithTitle:name];
    if (!item) {
        NSInteger position = NSApp.windowsMenu ? [main indexOfItemWithSubmenu:NSApp.windowsMenu] : -1;
        if (position < 0) position = [main indexOfItemWithTitle:@"Help"];
        if (position < 0) position = main.numberOfItems;
        item = [main insertItemWithTitle:name action:nil keyEquivalent:@"" atIndex:position];
        item.submenu = [[NSMenu alloc] initWithTitle:name];
    }
    return item.submenu;
}
- (void)installWorkspaceShortcuts:(NSMenu *)main {
    NSMenu *file = [self menuNamed:@"File" inMenu:main];
    if (![file itemWithTitle:@"New Session…"]) {
        NSMenuItem *item = [file itemWithTitle:@"New Window"];
        if (item && [item.keyEquivalent isEqual:@"n"] && item.keyEquivalentModifierMask == NSEventModifierFlagCommand)
            [file removeItem:item];
        item = [self addCommand:@"new" title:@"New Session…" key:@"n" modifiers:0 toMenu:file];
        [file removeItem:item];
        [file insertItem:item atIndex:0];
    }
    NSMenu *view = [self menuNamed:@"View" inMenu:main];
    if (![view itemWithTitle:@"Toggle Sidebar"]) {
        [self addCommand:@"sidebar" title:@"Toggle Sidebar" key:@"s" modifiers:NSEventModifierFlagControl toMenu:view];
        [self addCommand:@"group" title:@"Group by Folder" key:@"f" modifiers:NSEventModifierFlagShift toMenu:view];
        [self addCommand:@"show-archived" title:@"Show Archived" key:@"a" modifiers:NSEventModifierFlagShift toMenu:view];
        [view addItem:NSMenuItem.separatorItem];
        [self addCommand:@"zoom-in" title:@"Increase Terminal Text Size" key:@"=" modifiers:0 toMenu:view];
        NSMenuItem *plus = [self addCommand:@"zoom-in" title:@"Increase Terminal Text Size (+)" key:@"+"
            modifiers:0 toMenu:view];
        plus.hidden = YES;
        plus.allowsKeyEquivalentWhenHidden = YES;
        [self addCommand:@"zoom-out" title:@"Decrease Terminal Text Size" key:@"-" modifiers:0 toMenu:view];
        [self addCommand:@"zoom-reset" title:@"Reset Terminal Text Size" key:@"0" modifiers:0 toMenu:view];
        [view addItem:NSMenuItem.separatorItem];
        [self addCommand:@"recent-messages" title:@"Recent Messages…" key:@"" modifiers:0 toMenu:view];
    }
}
- (void)installMenus:(NSMenu *)main {
    NSMenu *application = main.itemArray.firstObject.submenu;
    if (self.state[@"actions"][@"diff-file-previous"]) {
        if (!self.hideItem) {
            for (NSMenuItem *item in application.itemArray) {
                if (item.action != @selector(hide:)) continue;
                self.hideItem = item;
                self.hideKey = item.keyEquivalent;
                item.keyEquivalent = @"";
                break;
            }
        }
    } else if (self.hideItem) {
        self.hideItem.keyEquivalent = self.hideKey;
        self.hideItem = nil;
        self.hideKey = nil;
    }
    if (application && ![application itemWithTitle:@"Settings…"]) {
        NSInteger index = 0;
        for (NSMenuItem *item in application.itemArray) {
            index++;
            if (item.isSeparatorItem) break;
        }
        NSMenuItem *item = [application insertItemWithTitle:@"Settings…" action:@selector(runCommand:)
            keyEquivalent:@"," atIndex:index];
        item.target = self;
        item.representedObject = @"settings";
        item.keyEquivalentModifierMask = NSEventModifierFlagCommand;
        [application insertItem:NSMenuItem.separatorItem atIndex:index + 1];
    }
    if (application && ![application itemWithTitle:@"Computer…"]) {
        NSInteger settingsIndex = [application indexOfItemWithTitle:@"Settings…"];
        NSMenuItem *computer = [application insertItemWithTitle:@"Computer…" action:@selector(runCommand:)
            keyEquivalent:@"" atIndex:settingsIndex + 1];
        computer.target = self;
        computer.representedObject = @"computer";
    }
    if (application) {
        NSMenuItem *about = nil;
        for (NSMenuItem *item in application.itemArray) {
            if (item.action == @selector(orderFrontStandardAboutPanel:) || [item.title hasPrefix:@"About "]) {
                about = item;
                break;
            }
        }
        if (!about) about = [application insertItemWithTitle:@"About Moomux"
            action:@selector(runCommand:) keyEquivalent:@"" atIndex:0];
        about.action = @selector(runCommand:);
        about.target = self;
        about.representedObject = @"about";
    }
    [self installWorkspaceShortcuts:main];
    if (![main itemWithTitle:@"Session"]) {
        NSInteger index = NSApp.windowsMenu ? [main indexOfItemWithSubmenu:NSApp.windowsMenu] : -1;
        NSMenuItem *item = [main insertItemWithTitle:@"Session" action:nil keyEquivalent:@""
            atIndex:index >= 0 ? index : main.numberOfItems];
        item.submenu = [self sessionMenu];
    }
    NSMenu *session = [main itemWithTitle:@"Session"].submenu;
    BOOL external = [self.state[@"externalDiff"] isEqual:@YES];
    [session itemWithTitle:@"Show Changes"].keyEquivalent = external ? @"" : @"d";
    [session itemWithTitle:@"Open in Diff Tool"].keyEquivalent = external ? @"d" : @"";
    NSMenu *help = NSApp.helpMenu ?: [main itemWithTitle:@"Help"].submenu;
    if (!help) {
        help = [[NSMenu alloc] initWithTitle:@"Help"];
        [main addItemWithTitle:@"Help" action:nil keyEquivalent:@""].submenu = help;
        NSApp.helpMenu = help;
    }
    if (![help itemWithTitle:@"Moomux Help"]) {
        NSMenuItem *item = [help insertItemWithTitle:@"Moomux Help" action:@selector(runCommand:) keyEquivalent:@"?" atIndex:0];
        item.target = self;
        item.representedObject = @"help";
    }
    if (![help itemWithTitle:@"What's New in Moomux"]) {
        NSMenuItem *item = [help addItemWithTitle:@"What's New in Moomux" action:@selector(showReleaseHistory:) keyEquivalent:@""];
        item.target = self;
    }
    if (![help itemWithTitle:@"Report an Issue…"]) {
        NSMenuItem *item = [help addItemWithTitle:@"Report an Issue…" action:@selector(runCommand:) keyEquivalent:@""];
        item.target = self;
        item.representedObject = @"report-issue";
    }
    if (![help itemWithTitle:@"Acknowledgements"]) {
        // The About sheet lists the acknowledgements.
        NSMenuItem *item = [help addItemWithTitle:@"Acknowledgements" action:@selector(runCommand:) keyEquivalent:@""];
        item.target = self;
        item.representedObject = @"about";
    }
}
- (void)userContentController:(WKUserContentController *)controller didReceiveScriptMessage:(WKScriptMessage *)message {
    WKSecurityOrigin *origin = message.frameInfo.securityOrigin;
    if (!message.frameInfo.isMainFrame || !MoomuxBundledOrigin(origin.protocol, origin.host)) return;
    NSDictionary *state = [message.body isKindOfClass:NSDictionary.class] ? message.body : nil;
    self.state = [state[@"revision"] isKindOfClass:NSString.class] &&
        [state[@"actions"] isKindOfClass:NSDictionary.class] ? state : nil;
    if (![self.state[@"changesOpen"] isEqual:@YES]) self.quitDeadline = 0;
    if (NSApp.mainMenu) [self installMenus:NSApp.mainMenu];
    // The check and title follow the page as soon as it says so, not only when AppKit next validates the item.
    NSDictionary *actions = state[@"actions"];
    for (NSMenuItem *item in [self menuNamed:@"View" inMenu:NSApp.mainMenu].itemArray) {
        id value = actions[item.representedObject];
        if (!value) continue;
        if ([item.representedObject isEqual:@"show-archived"])
            item.state = [value isEqual:@"on"] ? NSControlStateValueOn : NSControlStateValueOff;
        if ([item.representedObject isEqual:@"group"])
            item.title = [value isEqual:@"project"] ? @"Group by Project" : @"Group by Folder";
    }
}
@end

void moomux_install_session_menu(WKWebView *web) {
    MoomuxSessionCommands *commands = [MoomuxSessionCommands new];
    commands.web = web;
    __weak MoomuxSessionCommands *weakCommands = commands;
    commands.quitMonitor = [NSEvent addLocalMonitorForEventsMatchingMask:NSEventMaskKeyDown handler:^NSEvent *(NSEvent *event) {
        return [weakCommands consumeQuit:event] ? nil : event;
    }];
    [web.configuration.userContentController addScriptMessageHandler:commands name:@"moomuxSessionMenu"];
    if (NSApp.mainMenu) [commands installMenus:NSApp.mainMenu];
    [web evaluateJavaScript:@"window.dispatchEvent(new Event('moomux-session-menu-ready'))" completionHandler:nil];
}

// The session's PR link, else its ticket link (Swift's `MergeRight.link`),
// when an installed app handles it. `open` also launches it.
bool moomux_mergeright_link(const char *pr, const char *ticket, bool open) {
    const char *tags[] = {pr, ticket};
    for (int i = 0; i < 2; i++) {
        if (!tags[i]) continue;
        NSURL *url = MoomuxMergeRightURL([NSURL URLWithString:@(tags[i])]);
        if (!url) continue;
        if (![NSWorkspace.sharedWorkspace URLForApplicationToOpenURL:url]) return false;
        return open ? [NSWorkspace.sharedWorkspace openURL:url] : true;
    }
    return false;
}

bool moomux_open_keyboard_settings(void) {
    NSURL *url = [NSURL URLWithString:@"x-apple.systempreferences:com.apple.Keyboard-Settings.extension"];
    return [NSWorkspace.sharedWorkspace openURL:url];
}
