#import "inspector_routing.h"

BOOL MoomuxIsWebTag(NSURL *url) {
    NSString *scheme = url.scheme.lowercaseString;
    return ([scheme isEqual:@"https"] || [scheme isEqual:@"http"]) &&
        url.host.length && url.user == nil && url.password == nil;
}

static BOOL numberAt(NSArray<NSString *> *parts, NSUInteger i) {
    if (i >= parts.count || !parts[i].length) return NO;
    NSCharacterSet *notDigit = [NSCharacterSet characterSetWithCharactersInString:@"0123456789"].invertedSet;
    return [parts[i] rangeOfCharacterFromSet:notDigit].location == NSNotFound;
}

static BOOL mergeRightTarget(NSURLComponents *parts) {
    // Keep encoded separators encoded: only literal path segments identify
    // a PR or task. Splitting an absolute URL path leaves an initial "".
    NSArray<NSString *> *p = [parts.percentEncodedPath componentsSeparatedByString:@"/"];
    if ([parts.host.lowercaseString isEqual:@"github.com"])
        return p.count >= 5 && p[1].length && p[2].length && [p[3] isEqual:@"pull"] && numberAt(p, 4);
    if (![parts.host.lowercaseString isEqual:@"app.asana.com"]) return NO;
    NSUInteger task = [p indexOfObject:@"task"];
    return (task != NSNotFound && numberAt(p, task + 1)) ||
        (p.count >= 4 && [p[1] isEqual:@"0"] && numberAt(p, 2) && numberAt(p, 3));
}

BOOL MoomuxBundledOrigin(NSString *scheme, NSString *host) {
    if ([scheme isEqual:@"tauri"] && [host isEqual:@"localhost"]) return YES;
#ifdef MOOMUX_DEV_ORIGIN
    return [scheme isEqual:@"http"] && [host isEqual:@"127.0.0.1"];
#else
    return NO;
#endif
}

NSURL *MoomuxMergeRightURL(NSURL *url) {
    if (!MoomuxIsWebTag(url)) return nil;
    NSURLComponents *parts = [NSURLComponents componentsWithURL:url resolvingAgainstBaseURL:NO];
    if ([parts.scheme.lowercaseString isEqual:@"https"] && (!parts.port || parts.port.integerValue == 443) && mergeRightTarget(parts)) {
        NSURLComponents *mr = [NSURLComponents new];
        mr.scheme = @"mergeright";
        mr.host = @"open";
        mr.queryItems = @[[NSURLQueryItem queryItemWithName:@"url" value:url.absoluteString]];
        // A form-query decoder must also round-trip literal plus signs.
        mr.percentEncodedQuery = [mr.percentEncodedQuery stringByReplacingOccurrencesOfString:@"+" withString:@"%2B"];
        return mr.URL;
    }
    return nil;
}

BOOL MoomuxOpenPhoneWebLink(NSURL *url, BOOL preferMergeRight, BOOL (^installed)(NSURL *),
                            void (^openURL)(NSURL *, void (^)(BOOL))) {
    if (!MoomuxIsWebTag(url)) return NO;
    NSURL *target = preferMergeRight ? MoomuxMergeRightURL(url) : nil;
    if (target && installed(target)) {
        openURL(target, ^(BOOL opened) {
            if (!opened) openURL(url, nil);
        });
    } else {
        openURL(url, nil);
    }
    return YES;
}

MoomuxTagResult MoomuxRouteTag(NSURL *url, BOOL mergeRight, BOOL external,
                               BOOL (^installed)(NSURL *), BOOL (^openURL)(NSURL *)) {
    if (!MoomuxIsWebTag(url)) return MoomuxTagRejected;
    NSURL *mergeURL = mergeRight && !external ? MoomuxMergeRightURL(url) : nil;
    if (mergeURL && installed(mergeURL) && openURL(mergeURL)) return MoomuxTagOpened;
    NSURLComponents *parts = [NSURLComponents componentsWithURL:url resolvingAgainstBaseURL:NO];
    if ([parts.scheme.lowercaseString isEqual:@"https"] && (!parts.port || parts.port.integerValue == 443)) {
        if ([parts.host.lowercaseString isEqual:@"app.asana.com"]) {
            parts.scheme = @"asanadesktop";
            parts.host = @"";
            parts.port = nil;
            parts.percentEncodedPath = [@"/app" stringByAppendingString:parts.percentEncodedPath];
            NSURL *dest = parts.URL;
            if (dest && installed(dest) && openURL(dest)) return MoomuxTagOpened;
        }
    }
    if ([parts.host.lowercaseString isEqual:@"linear.app"] && (!parts.port || parts.port.integerValue == 443) &&
        [parts.scheme.lowercaseString isEqual:@"https"] && parts.percentEncodedPath.length > 1) {
        // Linear's form is linear://linear.app/<original path>; keep the host.
        parts.scheme = @"linear";
        NSURL *dest = parts.URL;
        if (dest && installed(dest) && openURL(dest)) return MoomuxTagOpened;
    }
    if (!external) return MoomuxTagNeedsSheet;
    return openURL(url) ? MoomuxTagOpened : MoomuxTagOpenFailed;
}

// A Command-clicked terminal link opens directly: MergeRight, a desktop app,
// then the default browser. No sheet.
BOOL MoomuxOpenTerminalWebLink(NSURL *url, BOOL mergeRight,
                               BOOL (^installed)(NSURL *), BOOL (^openURL)(NSURL *)) {
    if (!MoomuxIsWebTag(url)) return NO;
    return MoomuxRouteTag(url, mergeRight, NO, installed, openURL) == MoomuxTagOpened || openURL(url);
}
