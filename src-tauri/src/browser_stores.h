// The session browser's data stores, shared by the iPhone (phone_browser.m) and the Mac
// (mac_browser.m). Each computer and session gets its own WKWebsiteDataStore, which reaches
// the computer only through its core's proxy.
#import <WebKit/WebKit.h>

static inline BOOL MoomuxWebURL(NSURL *url) {
    NSString *scheme = url.scheme.lowercaseString;
    return url.host.length && ([scheme isEqual:@"http"] || [scheme isEqual:@"https"]);
}

// owner is the JSON [computer, session] from Rust. Sets *lastKey to the defaults key of the
// session's last page. Returns nil if the proxy cannot be configured.
WKWebsiteDataStore *MoomuxBrowserDataStore(NSString *owner, NSString *hostname, NSString **lastKey);

// Each platform closes its open browser for a session that has ended; lastKey identifies it.
void MoomuxBrowserEnded(NSString *lastKey);

void moomux_sweep_browsers(const char *computer, const char *sessions);
