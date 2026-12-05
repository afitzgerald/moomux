#import <Network/Network.h>
#import "browser_stores.h"

// Unlink before asynchronous removal: a newly created session with the old
// id must not inherit its cookies even if WebKit is still closing the browser.
static NSString *const storePrefix = @"sessionBrowser.store.";
static NSString *const pendingKey = @"sessionBrowser.pendingRemoval";

static NSString *urlKey(NSString *identifier) {
    return [@"sessionBrowser.url." stringByAppendingString:identifier];
}

WKWebsiteDataStore *MoomuxBrowserDataStore(NSString *owner, NSString *hostname, NSString **lastKey) {
    NSUserDefaults *defaults = NSUserDefaults.standardUserDefaults;
    NSString *key = [storePrefix stringByAppendingString:owner];
    NSUUID *identifier = [[NSUUID alloc] initWithUUIDString:[defaults stringForKey:key] ?: @""];
    if (!identifier) {
        identifier = NSUUID.UUID;
        [defaults setObject:identifier.UUIDString forKey:key];
    }
    // Core's ipc.TailnetProxyPort is fixed, independent of its IPC port.
    nw_endpoint_t endpoint = nw_endpoint_create_host(hostname.UTF8String, "45877");
    nw_proxy_config_t proxy = nw_proxy_config_create_http_connect(endpoint, NULL);
    if (!proxy) return nil;
    // No direct fallback: localhost must never resolve on this device.
    nw_proxy_config_set_failover_allowed(proxy, false);
    WKWebsiteDataStore *store = [WKWebsiteDataStore dataStoreForIdentifier:identifier];
    store.proxyConfigurations = @[proxy];
    *lastKey = urlKey(identifier.UUIDString);
    return store;
}

void moomux_sweep_browsers(const char *computer, const char *sessions) {
    NSUserDefaults *defaults = NSUserDefaults.standardUserDefaults;
    NSArray *ids = [NSJSONSerialization JSONObjectWithData:[@(sessions) dataUsingEncoding:NSUTF8StringEncoding]
                                                   options:0 error:nil];
    if (![ids isKindOfClass:NSArray.class]) return;
    NSSet *live = [NSSet setWithArray:ids];
    NSMutableSet *pending = [NSMutableSet setWithArray:[defaults stringArrayForKey:pendingKey] ?: @[]];
    for (NSString *key in defaults.dictionaryRepresentation) {
        if (![key hasPrefix:storePrefix]) continue;
        NSString *owner = [key substringFromIndex:storePrefix.length];
        NSArray *pair = [NSJSONSerialization JSONObjectWithData:[owner dataUsingEncoding:NSUTF8StringEncoding]
                                                       options:0 error:nil];
        if (![pair isKindOfClass:NSArray.class] || pair.count != 2 ||
            ![pair[0] isEqual:@(computer)] || [live containsObject:pair[1]]) continue;
        NSString *identifier = [defaults stringForKey:key];
        if (!identifier) continue;
        [pending addObject:identifier];
        MoomuxBrowserEnded(urlKey(identifier));
        [defaults removeObjectForKey:urlKey(identifier)];
        [defaults removeObjectForKey:key];
    }
    static NSMutableSet *removing;
    if (!removing) removing = [NSMutableSet new];
    if (!pending.count) return;
    [defaults setObject:pending.allObjects forKey:pendingKey];
    for (NSString *text in pending) {
        if ([removing containsObject:text]) continue;
        [removing addObject:text];
        [WKWebsiteDataStore removeDataStoreForIdentifier:[[NSUUID alloc] initWithUUIDString:text] completionHandler:^(NSError *error) {
            [removing removeObject:text];
            if (error) return;
            NSMutableArray *remaining = [[defaults stringArrayForKey:pendingKey] mutableCopy];
            [remaining removeObject:text];
            [defaults setObject:remaining forKey:pendingKey];
        }];
    }
}
