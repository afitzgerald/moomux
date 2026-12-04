#import <TargetConditionals.h>
#if TARGET_OS_OSX
#import <AppKit/AppKit.h>
#else
#import <UIKit/UIKit.h>
#endif

void moomux_write_clipboard(const char *text) {
    @autoreleasepool {
        NSString *string = [NSString stringWithUTF8String:text];
        if (!string) return;
#if TARGET_OS_OSX
        [NSPasteboard.generalPasteboard clearContents];
        [NSPasteboard.generalPasteboard setString:string forType:NSPasteboardTypeString];
#else
        UIPasteboard.generalPasteboard.string = string;
#endif
    }
}
