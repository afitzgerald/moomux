#import <Foundation/Foundation.h>
#include <stdbool.h>

// The file name rules every platform shares (safe_name.rs).
extern bool moomux_safe_file_name(const char *name, const char *ext, char *out, size_t len);

// A core-supplied name is display metadata only. Never resolve it on iOS.
// The only binary handlers enabled here are images/PDF with matching magic.
NSURL *MoomuxPreviewCopy(NSString *name, NSData *data, NSURL *temporary) {
    if (!data || data.length > 8 * 1024 * 1024) return nil;
    const unsigned char *p = data.bytes;
    NSString *ext;
    if (data.length >= 8 && !memcmp(p, "\x89PNG\r\n\x1a\n", 8)) ext = @"png";
    else if (data.length >= 3 && !memcmp(p, "\xff\xd8\xff", 3)) ext = @"jpg";
    else if (data.length >= 6 && (!memcmp(p, "GIF87a", 6) || !memcmp(p, "GIF89a", 6))) ext = @"gif";
    else if (data.length >= 5 && !memcmp(p, "%PDF-", 5)) ext = @"pdf";
    else {
        if ((data.length && memchr(p, 0, data.length)) ||
            ![[NSString alloc] initWithData:data encoding:NSUTF8StringEncoding]) return nil;
        ext = @"txt"; // Includes HTML/SVG/scripts: never hand them to an active renderer.
    }
    char safe[128];
    if (!moomux_safe_file_name(name.UTF8String ?: "", ext.UTF8String, safe, sizeof safe)) return nil;
    NSString *base = @(safe);
    NSURL *dir = [temporary URLByAppendingPathComponent:NSUUID.UUID.UUIDString isDirectory:YES];
    NSFileManager *fm = NSFileManager.defaultManager;
    if (![fm createDirectoryAtURL:dir withIntermediateDirectories:NO
                       attributes:@{NSFilePosixPermissions:@0700} error:nil]) return nil;
    NSURL *url = [dir URLByAppendingPathComponent:base];
    if ([data writeToURL:url options:NSDataWritingAtomic error:nil]) return url;
    [fm removeItemAtURL:dir error:nil];
    return nil;
}
