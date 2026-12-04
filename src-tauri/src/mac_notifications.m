#import <AppKit/AppKit.h>
#import <UserNotifications/UserNotifications.h>
#import "mac_notifications.h"

extern void moomux_select_waiting_notification(const void *bytes, NSUInteger length);
extern void moomux_refresh_dock_authorization(void);

@implementation MoomuxWaitingNotices {
    void (^_post)(NSString *, NSDictionary *);
    void (^_remove)(NSString *);
    // NSNull marks an episode suppressed while focused. It stays suppressed
    // until that waiting period ends, even if the user subsequently leaves.
    NSDictionary *_seen;
}
- (instancetype)initWithPost:(void (^)(NSString *, NSDictionary *))post remove:(void (^)(NSString *))remove {
    if ((self = [super init])) { _post = [post copy]; _remove = [remove copy]; }
    return self;
}
- (NSDictionary *)targetForKey:(NSString *)identifier {
    id target = _seen[identifier];
    return [target isKindOfClass:NSDictionary.class] ? target : nil;
}
- (BOOL)accepts:(NSString *)identifier { return [self targetForKey:identifier] != nil; }
- (void)routeResponse:(NSString *)identifier action:(NSString *)action prefix:(NSString *)prefix
               select:(void (^)(NSDictionary *))select {
    if (![action isEqual:UNNotificationDefaultActionIdentifier] || ![identifier hasPrefix:prefix]) return;
    NSDictionary *target = [self targetForKey:[identifier substringFromIndex:prefix.length]];
    if (target) select(target);
}
- (void)apply:(NSDictionary *)state appActive:(BOOL)active {
    NSMutableDictionary *next = [NSMutableDictionary new];
    NSDictionary *menu = state[@"menu"];
    for (NSDictionary *row in [menu[@"online"] boolValue] ? menu[@"rows"] : @[]) {
        if (![row[@"announce"] boolValue]) continue;
        NSString *host = state[@"host"], *sid = row[@"id"];
        NSArray *key = @[host, sid, state[@"generation"], row[@"since"]];
        NSData *encoded = [NSJSONSerialization dataWithJSONObject:key options:0 error:nil];
        NSString *identifier = [encoded base64EncodedStringWithOptions:0];
        if (_seen[identifier]) {
            next[identifier] = _seen[identifier];
        } else if (active && [sid isEqual:state[@"selected"]]) {
            next[identifier] = NSNull.null;
        } else {
            NSDictionary *target = @{@"host":host, @"id":sid, @"generation":state[@"generation"],
                                     @"since":row[@"since"], @"title":row[@"name"], @"project":row[@"project"]};
            next[identifier] = target;
            _post(identifier, target);
        }
    }
    for (NSString *identifier in _seen)
        if ([self accepts:identifier] && !next[identifier]) _remove(identifier);
    _seen = next;
}
@end

@interface MoomuxNoticeCenter : NSObject <UNUserNotificationCenterDelegate>
@property(nonatomic, strong) MoomuxWaitingNotices *notices;
@property(nonatomic, strong) UNUserNotificationCenter *center;
@property(nonatomic, copy) NSString *prefix;
@property(nonatomic, strong) NSMutableDictionary<NSString *, NSDictionary *> *pendingPermission;
@end

@implementation MoomuxNoticeCenter
- (void)remove:(NSString *)key {
    NSArray *ids = @[[self.prefix stringByAppendingString:key]];
    [self.pendingPermission removeObjectForKey:key];
    [self.center removePendingNotificationRequestsWithIdentifiers:ids];
    [self.center removeDeliveredNotificationsWithIdentifiers:ids];
}
- (void)post:(NSString *)key info:(NSDictionary *)info {
    if (self.pendingPermission) { self.pendingPermission[key] = info; return; }
    UNMutableNotificationContent *content = [UNMutableNotificationContent new];
    content.title = info[@"title"];
    NSString *host = info[@"host"];
    content.subtitle = host.length ? [NSString stringWithFormat:@"%@ · %@", info[@"project"],host] : info[@"project"];
    content.body = @"needs input";
    content.sound = UNNotificationSound.defaultSound;
    content.userInfo = info;
    NSString *identifier = [self.prefix stringByAppendingString:key];
    UNNotificationRequest *request = [UNNotificationRequest requestWithIdentifier:identifier content:content trigger:nil];
    __weak MoomuxNoticeCenter *weakSelf = self;
    [self.center addNotificationRequest:request withCompletionHandler:^(NSError *error) {
        if (!error) dispatch_async(dispatch_get_main_queue(), ^{
            // The session can stop waiting while the system schedules delivery.
            if (![weakSelf.notices accepts:key]) [weakSelf remove:key];
        });
    }];
}
- (instancetype)init {
    if (!(self = [super init])) return nil;
    self.center = UNUserNotificationCenter.currentNotificationCenter;
    self.center.delegate = self;
    self.prefix = [NSString stringWithFormat:@"moomux.waiting.%@.", NSUUID.UUID.UUIDString];
    self.pendingPermission = [NSMutableDictionary new];
    __weak MoomuxNoticeCenter *weakSelf = self;
    self.notices = [[MoomuxWaitingNotices alloc] initWithPost:^(NSString *key, NSDictionary *info) {
        [weakSelf post:key info:info];
    } remove:^(NSString *key) { [weakSelf remove:key]; }];
    [self.center getDeliveredNotificationsWithCompletionHandler:^(NSArray<UNNotification *> *notifications) {
        NSMutableArray *old = [NSMutableArray new];
        for (UNNotification *note in notifications) {
            NSString *key = note.request.identifier;
            if ([key hasPrefix:@"moomux.waiting."] && ![key hasPrefix:self.prefix]) [old addObject:key];
        }
        if (old.count) [self.center removeDeliveredNotificationsWithIdentifiers:old];
    }];
    [self.center requestAuthorizationWithOptions:UNAuthorizationOptionAlert | UNAuthorizationOptionSound | UNAuthorizationOptionBadge
        completionHandler:^(BOOL granted, __unused NSError *error) {
            dispatch_async(dispatch_get_main_queue(), ^{
                NSDictionary *pending = self.pendingPermission;
                self.pendingPermission = nil;
                if (!granted) return;
                moomux_refresh_dock_authorization();
                for (NSString *key in pending)
                    if ([self.notices accepts:key]) [self post:key info:pending[key]];
            });
        }];
    return self;
}
- (void)userNotificationCenter:(UNUserNotificationCenter *)center didReceiveNotificationResponse:(UNNotificationResponse *)response
         withCompletionHandler:(void (^)(void))done {
    UNNotificationRequest *request = response.notification.request;
    dispatch_async(dispatch_get_main_queue(), ^{
        [self.notices routeResponse:request.identifier action:response.actionIdentifier prefix:self.prefix select:^(NSDictionary *target) {
            NSData *data = [NSJSONSerialization dataWithJSONObject:target options:0 error:nil];
            moomux_select_waiting_notification(data.bytes, data.length);
        }];
        done();
    });
}
@end

void moomux_update_waiting_notifications(const void *bytes, NSUInteger length) {
    NSBundle *bundle = NSBundle.mainBundle;
    if (!bundle.bundleIdentifier || ![bundle.bundleURL.pathExtension isEqual:@"app"] ||
        getenv("TAURI_WEBDRIVER_PORT")) return;
    static MoomuxNoticeCenter *adapter;
    if (!adapter) adapter = [MoomuxNoticeCenter new];
    NSDictionary *state = [NSJSONSerialization JSONObjectWithData:[NSData dataWithBytes:bytes length:length] options:0 error:nil];
    if (state) [adapter.notices apply:state appActive:NSApp.isActive];
}
