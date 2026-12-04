#import <Foundation/Foundation.h>
#import <TargetConditionals.h>

// The previous Swift app shared this bundle ID, so its saved preferences are
// this app's own defaults. Return only the keys the web UI knows how to adopt,
// as JSON text (NSData values are JSON documents already). Nothing is written.
char *moomux_swift_defaults(void) {
    @autoreleasepool {
#if TARGET_OS_OSX
        NSArray<NSString *> *keys = @[@"coreHost", @"corePort", @"sidebarOnRight", @"showProjectEmoji",
            @"listFontSize", @"listFontFamily", @"autoFocusNewSession", @"mergeRightLinks",
            @"showMenuBarEmoji", @"folderFirst", @"showFreeQuota", @"promptSnippets"];
#else
        NSArray<NSString *> *keys = @[@"computers", @"snippets", @"terminalFontSize",
            @"hidesWhitespaceChanges", @"folderFirst", @"showFreeQuota", @"promptSnippets"];
#endif
        NSString *bundle = NSBundle.mainBundle.bundleIdentifier;
        NSDictionary *domain = bundle ? [NSUserDefaults.standardUserDefaults persistentDomainForName:bundle] : nil;
        NSMutableDictionary *found = [NSMutableDictionary dictionary];
        for (NSString *key in keys) {
            id value = domain[key];
            if ([value isKindOfClass:NSData.class]) value = [[NSString alloc] initWithData:value encoding:NSUTF8StringEncoding];
            // One value JSON can't hold (NaN, infinity) skips that key, not the whole import.
            if (([value isKindOfClass:NSString.class] || [value isKindOfClass:NSNumber.class]) &&
                [NSJSONSerialization isValidJSONObject:@[value]]) found[key] = value;
        }
        NSData *json = [NSJSONSerialization dataWithJSONObject:found options:0 error:nil];
        NSString *text = json ? [[NSString alloc] initWithData:json encoding:NSUTF8StringEncoding] : nil;
        return text ? strdup(text.UTF8String) : NULL;
    }
}
