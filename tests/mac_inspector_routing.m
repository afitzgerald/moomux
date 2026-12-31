#import "../src-tauri/src/inspector_routing.h"
#include <stdlib.h>

// No AppKit or Launch Services linkage. The only possible "open" records a URL.
static void check(NSString *input, BOOL enabled, BOOL external, NSArray *installed,
                  NSArray *refused, MoomuxTagResult result, NSArray *expectedSchemes) {
    NSMutableArray *attempts = [NSMutableArray new];
    NSURL *original = [NSURL URLWithString:input];
    MoomuxTagResult actual = MoomuxRouteTag(original, enabled, external, ^BOOL(NSURL *url) {
        return [installed containsObject:url.scheme];
    }, ^BOOL(NSURL *url) {
        [attempts addObject:url.scheme];
        if ([url.scheme isEqual:@"mergeright"]) {
            NSURLComponents *parts = [NSURLComponents componentsWithURL:url resolvingAgainstBaseURL:NO];
            if (![parts.host isEqual:@"open"] || parts.queryItems.count != 1 ||
                ![parts.queryItems[0].name isEqual:@"url"] || ![parts.queryItems[0].value isEqual:input]) abort();
        } else if ([url.scheme isEqual:@"asanadesktop"]) {
            NSString *expected = [input stringByReplacingOccurrencesOfString:@"https://app.asana.com/"
                withString:@"asanadesktop:///app/"];
            if (![url.absoluteString isEqual:expected]) abort();
        } else if ([url.scheme isEqual:@"linear"]) {
            NSString *expected = [input stringByReplacingOccurrencesOfString:@"https://" withString:@"linear://"];
            if (![url.absoluteString isEqual:expected]) abort();
        } else if (![url isEqual:original]) abort();
        return ![refused containsObject:url.scheme];
    });
    if (actual != result || ![attempts isEqual:expectedSchemes]) {
        NSLog(@"Unexpected routing for %@: %ld, attempts %@", input, (long)actual, attempts);
        exit(1);
    }
}

static void checkPhone(NSString *input, BOOL enabled, BOOL installed, BOOL opens, NSArray *expected) {
    NSMutableArray *attempts = [NSMutableArray new];
    NSURL *original = [NSURL URLWithString:input];
    BOOL accepted = MoomuxOpenPhoneWebLink(original, enabled, ^BOOL(NSURL *target) {
        return installed;
    }, ^(NSURL *target, void (^finished)(BOOL)) {
        [attempts addObject:target.scheme];
        if (finished) finished(opens);
        else if (![target isEqual:original]) abort();
    });
    if (accepted != (expected.count > 0) || ![attempts isEqual:expected]) abort();
}

int main(void) {
    @autoreleasepool {
        NSArray *mr = @[@"mergeright"], *asana = @[@"asanadesktop"], *both = @[@"mergeright", @"asanadesktop"];
        NSString *pr = @"https://github.com/demo/repo/pull/12?view=x%20y&x=a+b#comment";
        NSURL *files = MoomuxMergeRightURL([NSURL URLWithString:@"https://github.com/demo/repo/pull/12/files?view=x%20y&x=a+b#comment"]);
        if (![files isEqual:MoomuxMergeRightURL([NSURL URLWithString:pr])]) abort();
        NSString *task = @"https://app.asana.com/1/12/project/34/task/56?focus=true&x=a+b#notes";
        checkPhone(pr, YES, YES, YES, mr);
        checkPhone(task, YES, YES, YES, @[@"https"]);
        checkPhone(pr, NO, YES, YES, @[@"https"]);
        checkPhone(task, YES, NO, NO, @[@"https"]);
        checkPhone(pr, YES, YES, NO, @[@"mergeright", @"https"]);
        checkPhone(@"https://github.com/demo/repo/pull/new/branch", YES, YES, YES, @[@"https"]);
        checkPhone(@"http://example.org/ticket", YES, YES, YES, @[@"http"]);
        checkPhone(@"mergeright://open", YES, YES, YES, @[]);
        check(pr, YES, NO, both, @[], MoomuxTagOpened, mr);
        check(pr, NO, NO, both, @[], MoomuxTagNeedsSheet, @[]);
        check(pr, YES, NO, @[], @[], MoomuxTagNeedsSheet, @[]);
        check(pr, YES, NO, both, mr, MoomuxTagNeedsSheet, mr);
        check(task, YES, NO, both, @[], MoomuxTagOpened, asana);
        check(task, YES, NO, asana, @[], MoomuxTagOpened, asana);
        check(task, NO, NO, both, @[], MoomuxTagOpened, asana);
        check(task, YES, NO, @[], @[], MoomuxTagNeedsSheet, @[]);
        check(@"https://app.asana.com/0/123/456", YES, NO, both, @[], MoomuxTagOpened, asana);
        check(@"https://app.asana.com/0/inbox/123", YES, NO, both, @[], MoomuxTagOpened, asana);
        {   // Terminal links never need a sheet: fall back to the browser.
            NSMutableArray *seen = [NSMutableArray new];
            NSURL *u = [NSURL URLWithString:@"https://example.org/x"];
            if (!MoomuxOpenTerminalWebLink(u, YES, ^BOOL(NSURL *t) { return NO; },
                    ^BOOL(NSURL *t) { [seen addObject:t.scheme]; return YES; }) || ![seen isEqual:@[@"https"]]) abort();
            if (MoomuxOpenTerminalWebLink([NSURL URLWithString:@"file:///tmp/a"], YES, ^BOOL(NSURL *t) { return YES; },
                    ^BOOL(NSURL *t) { return YES; })) abort();
        }
        NSArray *linear = @[@"linear"];
        NSString *issue = @"https://linear.app/team/issue/ENG-1/title?x=a+b#c";
        checkPhone(issue, YES, YES, YES, mr);
        checkPhone(issue, YES, YES, NO, @[@"mergeright", @"https"]);
        check(issue, YES, NO, mr, @[], MoomuxTagOpened, mr);
        check(issue, YES, NO, linear, @[], MoomuxTagOpened, linear);
        check(@"https://linear.app/team/issue/not-an-id", YES, NO, mr, @[], MoomuxTagNeedsSheet, @[]);
        check(@"https://linear.app/team/issue/ENG-1/title/extra", YES, NO, mr, @[], MoomuxTagNeedsSheet, @[]);
        check(issue, NO, NO, linear, @[], MoomuxTagOpened, linear);
        check(issue, NO, NO, @[], @[], MoomuxTagNeedsSheet, @[]);
        check(issue, NO, YES, @[], @[], MoomuxTagOpened, @[@"https"]);
        check(@"https://linear.app/", NO, NO, linear, @[], MoomuxTagNeedsSheet, @[]);
        check(@"https://linear.app.evil.test/team/issue/1", NO, NO, linear, @[], MoomuxTagNeedsSheet, @[]);
        check(pr, YES, YES, both, @[], MoomuxTagOpened, @[@"https"]);
        check(task, YES, YES, both, @[], MoomuxTagOpened, asana);
        check(task, YES, YES, @[], @[], MoomuxTagOpened, @[@"https"]);
        check(task, YES, YES, both, asana, MoomuxTagOpened, @[@"asanadesktop", @"https"]);
        check(pr, YES, YES, @[], @[@"https"], MoomuxTagOpenFailed, @[@"https"]);
        for (NSString *url in @[@"https://github.com/demo/repo/pull/new/branch", @"https://github.com/demo/pull/issues/3",
            @"https://github.com/demo/repo/pull/%2F12", @"https://github.com.example.test/demo/repo/pull/1",
            @"https://github.com:444/demo/repo/pull/1", @"http://github.com/demo/repo/pull/1",
            @"https://app.asana.com.evil.test/task/12"])
            check(url, YES, NO, both, @[], MoomuxTagNeedsSheet, @[]);
        for (NSString *url in @[@"file:///tmp/a", @"T-123", @"mergeright://open", @"asanadesktop:///app/1",
            @"https://user:pw@github.com/demo/repo/pull/12"])
            check(url, YES, YES, both, @[], MoomuxTagRejected, @[]);
    }
    return 0;
}
