#import "../src-tauri/src/mac_notifications.h"
#import <UserNotifications/UserNotifications.h>
#include <assert.h>
#include <stdio.h>

// Link the real reconciliation code but never initialize a native center.
void moomux_refresh_dock_authorization(void) { abort(); }
void moomux_select_waiting_notification(const void *bytes, NSUInteger length) { abort(); }

int main(void) {
    @autoreleasepool {
        NSMutableArray *posts = [NSMutableArray new], *removes = [NSMutableArray new];
        MoomuxWaitingNotices *notifier = [[MoomuxWaitingNotices alloc] initWithPost:^(NSString *key, NSDictionary *target) {
            [posts addObject:key];
        } remove:^(NSString *key) { [removes addObject:key]; }];
        NSMutableDictionary *row = [@{@"id":@"a|🐮", @"name":@"Fixture", @"project":@"One",
            @"announce":@NO, @"since":@1} mutableCopy];
        NSMutableDictionary *menu = [@{@"online":@YES, @"rows":@[row]} mutableCopy];
        NSMutableDictionary *state = [@{@"host":@"A", @"selected":row[@"id"], @"generation":@1, @"menu":menu} mutableCopy];
        [notifier apply:state appActive:NO];
        assert(posts.count == 0); // Cold start.
        row[@"announce"] = @YES;
        [notifier apply:state appActive:YES];
        [notifier apply:state appActive:NO];
        assert(posts.count == 0); // Don't replay the suppressed episode on blur.
        row[@"since"] = @2;
        [notifier apply:state appActive:NO]; // Selection alone isn't suppression.
        [notifier apply:state appActive:NO];
        assert(posts.count == 1);
        NSString *first = posts.lastObject;
        assert([[notifier targetForKey:first][@"id"] isEqual:row[@"id"]]);
        assert([[notifier targetForKey:first][@"host"] isEqual:@"A"]);
        row[@"since"] = @3;
        state[@"host"] = @"B"; state[@"generation"] = @2; state[@"selected"] = @"other";
        [notifier apply:state appActive:YES]; // Same ID, another host, another selection.
        assert(posts.count == 2 && [removes isEqual:@[first]]);
        NSString *second = posts.lastObject;
        assert(![first isEqual:second] && [notifier targetForKey:first] == nil);
        assert([[notifier targetForKey:second][@"host"] isEqual:@"B"]);
        NSMutableArray *routed = [NSMutableArray new];
        void (^select)(NSDictionary *) = ^(NSDictionary *target) { [routed addObject:target]; };
        NSString *prefix = @"run2.", *valid = [prefix stringByAppendingString:second];
        [notifier routeResponse:[@"old." stringByAppendingString:second] action:UNNotificationDefaultActionIdentifier prefix:prefix select:select];
        [notifier routeResponse:[prefix stringByAppendingString:first] action:UNNotificationDefaultActionIdentifier prefix:prefix select:select];
        [notifier routeResponse:valid action:UNNotificationDismissActionIdentifier prefix:prefix select:select];
        [notifier routeResponse:valid action:UNNotificationDefaultActionIdentifier prefix:prefix select:select];
        assert(routed.count == 1 && [routed[0][@"host"] isEqual:@"B"] && [routed[0][@"id"] isEqual:row[@"id"]]);
        menu[@"rows"] = @[]; // Parked, removed or archived.
        [notifier apply:state appActive:YES];
        [notifier apply:state appActive:YES];
        assert(removes.count == 2 && [removes.lastObject isEqual:second]);
        assert([notifier targetForKey:second] == nil && posts.count == 2);
        [notifier routeResponse:valid action:UNNotificationDefaultActionIdentifier prefix:prefix select:select];
        assert(routed.count == 1);
        puts("PASS recording notifier: seed, suppression, deduplication, withdrawal, host-qualified and stale callbacks; no UN center.");
    }
}
