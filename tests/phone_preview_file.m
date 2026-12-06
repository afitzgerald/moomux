#import <Foundation/Foundation.h>

// Links the Rust library for the shared name rules (safe_name.rs):
// cargo build -p moomux-tauri --lib
// clang -fobjc-arc tests/phone_preview_file.m src-tauri/src/phone_preview_file.m \
//   target/debug/libmoomux_app.a -framework Foundation -framework AppKit -framework WebKit -framework Carbon \
//   -framework Network -framework UserNotifications -framework CoreText -framework Security \
//   -framework SystemConfiguration -framework IOKit -Wl,-dead_strip,-undefined,dynamic_lookup -o .build/preview-test
// .build/preview-test <scratch directory>
extern NSURL *MoomuxPreviewCopy(NSString *, NSData *, NSURL *);

int main(int argc, const char **argv) {
    @autoreleasepool {
        NSCAssert(argc == 2, @"supply the scratch directory");
        NSURL *root = [NSURL fileURLWithPath:[NSString stringWithUTF8String:argv[1]] isDirectory:YES].absoluteURL;
        NSData *text = [@"synthetic\n" dataUsingEncoding:NSUTF8StringEncoding];
        for (NSArray *pair in @[@[@"../../elsewhere/Makefile", @"Makefile.txt"], @[@"..", @"file.txt"],
                                 @[@".env", @"env.txt"], @[@"report\u202Efdp.exe", @"report_fdp.exe.txt"], @[@"doc.html", @"doc.html.txt"],
                                 @[@"source.rs", @"source.rs.txt"], @[@"fake.png", @"fake.png.txt"]]) {
            NSURL *copy = MoomuxPreviewCopy(pair[0], text, root);
            NSCAssert([copy.lastPathComponent isEqual:pair[1]], @"%@", copy);
            NSCAssert([copy.URLByDeletingLastPathComponent.URLByDeletingLastPathComponent.path isEqual:root.path], @"escaped scratch");
            NSCAssert([[NSData dataWithContentsOfURL:copy] isEqual:text], @"bytes changed");
            NSCAssert([NSFileManager.defaultManager removeItemAtURL:copy.URLByDeletingLastPathComponent error:NULL], @"cleanup");
        }
        NSCAssert(!MoomuxPreviewCopy(@"unknown", [NSMutableData dataWithLength:8], root), @"binary accepted");
        NSCAssert(!MoomuxPreviewCopy(@"large", [NSMutableData dataWithLength:8*1024*1024+1], root), @"oversize accepted");
        NSURL *png = MoomuxPreviewCopy(@"wrong.pdf", [NSData dataWithBytes:"\x89PNG\r\n\x1a\n" length:8], root);
        NSCAssert([png.pathExtension isEqual:@"png"], @"signature did not determine extension");
        [NSFileManager.defaultManager removeItemAtURL:png.URLByDeletingLastPathComponent error:NULL];
        puts("PASS: synthetic preview names, private directory containment, bytes, binary/size limits and extension selection");
    }
}
