#import <AppKit/AppKit.h>
#include <stdbool.h>
#import "inspector_routing.h"

extern NSURL *MoomuxPreviewCopy(NSString *, NSData *, NSURL *);

// The default app may outlive Moomux. Also remove outstanding private copies
// on normal process exit, when the task's completion handler can no longer run.
static NSMutableSet<NSURL *> *pendingDirectories(void) {
    static NSMutableSet<NSURL *> *directories;
    static dispatch_once_t once;
    dispatch_once(&once, ^{
        directories = [NSMutableSet set];
        atexit_b(^{
            @autoreleasepool {
                @synchronized (directories) {
                    for (NSURL *dir in directories)
                        [NSFileManager.defaultManager removeItemAtURL:dir error:nil];
                }
            }
        });
    });
    return directories;
}

// The opener receives only a private regular-file copy with an inert, known
// extension. In particular it never receives the core's filesystem path.
// Text opens only when the reader asked for it ("Open in default app" on a text preview), and
// always as an inert .txt copy.
BOOL MoomuxOpenTerminalBinary(NSString *name, NSData *data, NSURL *temporary, BOOL allowText, BOOL (^launch)(NSTask *)) {
    NSURL *copy = MoomuxPreviewCopy(name, data, temporary);
    if (!copy) return NO;
    NSURL *directory = copy.URLByDeletingLastPathComponent;
    NSMutableSet *pending = pendingDirectories();
    @synchronized (pending) { [pending addObject:directory]; }
    void (^cleanup)(void) = ^{
        @synchronized (pending) {
            if ([NSFileManager.defaultManager removeItemAtURL:directory error:nil])
                [pending removeObject:directory];
        }
    };
    if (!allowText && [copy.pathExtension.lowercaseString isEqual:@"txt"]) {
        cleanup();
        return NO;
    }
    NSTask *task = [NSTask new];
    task.executableURL = [NSURL fileURLWithPath:@"/usr/bin/open"];
    task.arguments = @[@"-W", copy.path]; // Wait before removing an asynchronously opened file.
    task.terminationHandler = ^(NSTask * __unused finished) { cleanup(); };
    if (!launch(task)) {
        cleanup();
        return NO;
    }
    return YES;
}

bool moomux_mac_terminal_binary(const char *name, const char *base64, bool text) {
    @autoreleasepool {
        NSString *filename = [NSString stringWithUTF8String:name];
        NSData *data = [[NSData alloc] initWithBase64EncodedString:[NSString stringWithUTF8String:base64] options:0];
        if (!filename || !data) return false;
        return MoomuxOpenTerminalBinary(filename, data, NSFileManager.defaultManager.temporaryDirectory, text,
            ^BOOL(NSTask *task) {
                return [task launchAndReturnError:nil];
            });
    }
}

bool moomux_reveal_terminal_file(const char *path) {
    @autoreleasepool {
        NSString *filename = [NSString stringWithUTF8String:path];
        if (![filename hasPrefix:@"/"] || [filename hasPrefix:@"//"] ||
            ![NSFileManager.defaultManager fileExistsAtPath:filename]) return false;
        NSURL *url = [NSURL fileURLWithPath:filename];
        dispatch_async(dispatch_get_main_queue(), ^{
            [NSWorkspace.sharedWorkspace activateFileViewerSelectingURLs:@[url]];
        });
        return true;
    }
}

bool moomux_open_terminal_url(const char *text, bool mergeRight) {
    @autoreleasepool {
        NSURL *url = [NSURL URLWithString:[NSString stringWithUTF8String:text]];
        NSWorkspace *workspace = NSWorkspace.sharedWorkspace;
        return url && MoomuxOpenTerminalWebLink(url, mergeRight,
            ^BOOL(NSURL *target) { return [workspace URLForApplicationToOpenURL:target] != nil; },
            ^BOOL(NSURL *target) { return [workspace openURL:target]; });
    }
}
