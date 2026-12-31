#import "inspector_routing.h"

BOOL MoomuxIsWebTag(NSURL *url) {
    NSString *scheme = url.scheme.lowercaseString;
    return ([scheme isEqual:@"https"] || [scheme isEqual:@"http"]) &&
        url.host.length && url.user == nil && url.password == nil;
}

// Match ui/mergeright-link.js. Keep encoded separators encoded.
static BOOL mergeRightTarget(NSURLComponents *parts) {
    NSString *path = parts.percentEncodedPath;
    if ([parts.host.lowercaseString isEqual:@"github.com"]) {
        NSRange pr = [path rangeOfString:@"^/[a-zA-Z0-9-]+/[a-zA-Z0-9_.-]+/pull/[0-9]+(?=/|$)"
                                options:NSRegularExpressionSearch];
        if (pr.location == NSNotFound) return NO;
        parts.percentEncodedPath = [path substringWithRange:pr];
        return YES;
    }
    if (![parts.host.lowercaseString isEqual:@"linear.app"]) return NO;
    NSString *issue = @"^/[^/]+/issue/(?:[a-zA-Z][a-zA-Z0-9]*-[0-9]+|"
                       "[0-9a-fA-F]{8}-(?:[0-9a-fA-F]{4}-){3}[0-9a-fA-F]{12})(?:/[^/]+)?/?$";
    return [path rangeOfString:issue options:NSRegularExpressionSearch].location != NSNotFound;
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
        mr.queryItems = @[[NSURLQueryItem queryItemWithName:@"url" value:parts.string]];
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
