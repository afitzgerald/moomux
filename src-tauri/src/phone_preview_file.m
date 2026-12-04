#import <Foundation/Foundation.h>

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
    NSString *base = name.lastPathComponent ?: @"";
    NSCharacterSet *allowed = [NSCharacterSet characterSetWithCharactersInString:
        @"abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789-_ ."];
    base = [[base componentsSeparatedByCharactersInSet:allowed.invertedSet] componentsJoinedByString:@"_"];
    base = [base stringByTrimmingCharactersInSet:NSCharacterSet.whitespaceCharacterSet];
    if (base.length > 96) base = [base substringToIndex:96];
    if (!base.length || [base isEqual:@"."] || [base isEqual:@".."]) base = @"file";
    if (![base.pathExtension.lowercaseString isEqual:ext]) base = [base stringByAppendingPathExtension:ext];
    NSURL *dir = [temporary URLByAppendingPathComponent:NSUUID.UUID.UUIDString isDirectory:YES];
    NSFileManager *fm = NSFileManager.defaultManager;
    if (![fm createDirectoryAtURL:dir withIntermediateDirectories:NO
                       attributes:@{NSFilePosixPermissions:@0700} error:nil]) return nil;
    NSURL *url = [dir URLByAppendingPathComponent:base];
    if ([data writeToURL:url options:NSDataWritingAtomic error:nil]) return url;
    [fm removeItemAtURL:dir error:nil];
    return nil;
}
