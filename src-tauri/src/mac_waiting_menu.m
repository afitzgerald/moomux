#import <AppKit/AppKit.h>

extern void moomux_select_waiting_session(uint64_t generation, uint64_t since, const void *idBytes, NSUInteger length);

@interface MoomuxWaitingTarget : NSObject
- (void)selectWaiting:(NSMenuItem *)sender;
@end

@implementation MoomuxWaitingTarget
- (void)selectWaiting:(NSMenuItem *)sender {
    NSDictionary *token = sender.representedObject;
    NSData *data = [token[@"id"] dataUsingEncoding:NSUTF8StringEncoding];
    moomux_select_waiting_session([token[@"generation"] unsignedLongLongValue],
        [token[@"since"] unsignedLongLongValue], data.bytes, data.length);
}
@end

// Building the menu does not register a system status item (also used by
// the isolated AppKit check). Tokens belong to the rendered item, not its index.
NSMenu *MoomuxWaitingMenu(NSDictionary *state, id target) {
    NSMenu *menu = [[NSMenu alloc] initWithTitle:@"Moomux"];
    NSDictionary *model = state[@"menu"];
    BOOL online = [model[@"online"] boolValue];
    NSArray *rows = online ? model[@"rows"] : @[];
    for (NSDictionary *row in rows) {
        NSString *emoji = model[@"emoji"][row[@"project"]];
        NSString *title = [NSString stringWithFormat:@"%@%@%@ — %@", emoji.length ? emoji : row[@"project"],
            emoji.length ? @" " : @" · ", row[@"name"], row[@"label"]];
        NSMenuItem *item = [menu addItemWithTitle:title action:@selector(selectWaiting:) keyEquivalent:@""];
        item.target = target;
        item.representedObject = @{@"generation":state[@"generation"], @"id":row[@"id"], @"since":row[@"since"]};
    }
    if (!rows.count) {
        [menu addItemWithTitle:online ? @"Nothing needs you" : @"moomux serve isn't running" action:nil keyEquivalent:@""].enabled = NO;
    }
    [menu addItem:NSMenuItem.separatorItem];
    [menu addItemWithTitle:@"Quit Moomux" action:@selector(terminate:) keyEquivalent:@""].target = NSApp;
    return menu;
}

NSString *MoomuxWaitingCountTitle(NSUInteger count) {
    return count ? [NSString stringWithFormat:@" %lu", (unsigned long)count] : @"";
}

void moomux_update_waiting_menu(const void *bytes, NSUInteger length) {
    static NSStatusItem *item;
    static MoomuxWaitingTarget *target;
    NSDictionary *state = [NSJSONSerialization JSONObjectWithData:[NSData dataWithBytes:bytes length:length] options:0 error:nil];
    if (!state) return;
    if (!item) {
        item = [NSStatusBar.systemStatusBar statusItemWithLength:NSVariableStatusItemLength];
        target = [MoomuxWaitingTarget new];
        NSURL *iconURL = [NSBundle.mainBundle URLForResource:@"MenuBarIcon" withExtension:@"svg"];
        NSImage *icon = iconURL ? [[NSImage alloc] initWithContentsOfURL:iconURL] : nil;
        if (icon) {
            icon.template = YES;
            icon.size = NSMakeSize(18, 18);
            icon.accessibilityDescription = @"Moomux";
        }
        item.button.image = icon ?: [NSImage imageWithSystemSymbolName:@"terminal" accessibilityDescription:@"Moomux"];
        item.button.toolTip = @"Moomux waiting sessions";
    }
    item.button.title = MoomuxWaitingCountTitle([state[@"count"] unsignedIntegerValue]);
    item.menu = MoomuxWaitingMenu(state, target);
}
