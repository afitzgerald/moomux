#import <Foundation/Foundation.h>
#include <assert.h>
#include <sys/stat.h>

extern BOOL MoomuxOpenTerminalBinary(NSString *, NSData *, NSURL *, BOOL, BOOL (^)(NSTask *));

int main(int argc, char **argv) {
    @autoreleasepool {
        assert(argc == 2);
        NSURL *tmp = [NSURL fileURLWithPath:[NSString stringWithUTF8String:argv[1]] isDirectory:YES];
        NSData *data = [[NSData alloc] initWithBase64EncodedString:
            @"iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aB8kAAAAASUVORK5CYII=" options:0];
        __block NSURL *copy;
        __block NSTask *recorded;
        BOOL (^opener)(NSTask *) = ^BOOL(NSTask *task) {
            assert([task.executableURL.path isEqual:@"/usr/bin/open"]);
            assert(task.arguments.count == 2 && [task.arguments.firstObject isEqual:@"-W"]);
            NSURL *url = [NSURL fileURLWithPath:task.arguments.lastObject];
            copy = url;
            recorded = task;
            assert([url.URLByDeletingLastPathComponent.URLByDeletingLastPathComponent.path isEqual:tmp.path]);
            assert([url.pathExtension isEqual:@"png"]);
            assert([[NSData dataWithContentsOfURL:url] isEqual:data]);
            struct stat info;
            assert(lstat(url.fileSystemRepresentation, &info) == 0 && S_ISREG(info.st_mode) && !(info.st_mode & 0111));
            assert(lstat(url.URLByDeletingLastPathComponent.fileSystemRepresentation, &info) == 0 && (info.st_mode & 0777) == 0700);
            return YES;
        };
        assert(MoomuxOpenTerminalBinary(@"/untrusted/../../unsafe.command", data, tmp, NO, opener));
        recorded.terminationHandler(recorded);
        assert(![NSFileManager.defaultManager fileExistsAtPath:copy.URLByDeletingLastPathComponent.path]);
        assert(!MoomuxOpenTerminalBinary(@"fake.png", [@"#!/bin/sh" dataUsingEncoding:NSUTF8StringEncoding], tmp, NO, opener));
        assert(!MoomuxOpenTerminalBinary(@"refused.png", data, tmp, NO, ^BOOL(NSTask *task) {
            copy = [NSURL fileURLWithPath:task.arguments.lastObject]; return NO;
        }));
        assert(![NSFileManager.defaultManager fileExistsAtPath:copy.URLByDeletingLastPathComponent.path]);
        // The caller checks the directory is empty after normal process exit
        // even when the simulated external app outlives this process.
        assert(MoomuxOpenTerminalBinary(@"running.png", data, tmp, NO, opener));
        // Text opens only on request, and then as .txt whatever its name says.
        NSData *csv = [@"a,b\n" dataUsingEncoding:NSUTF8StringEncoding];
        assert(!MoomuxOpenTerminalBinary(@"rows.csv", csv, tmp, NO, opener));
        __block NSString *textExt;
        assert(MoomuxOpenTerminalBinary(@"run.command", csv, tmp, YES, ^BOOL(NSTask *task) {
            textExt = [NSURL fileURLWithPath:task.arguments.lastObject].pathExtension; return YES;
        }));
        assert([textExt isEqual:@"txt"]);
        puts("PASS: exact PNG bytes, private non-executable copy, misleading name neutralized, rejection and cleanup");
    }
    return 0;
}
