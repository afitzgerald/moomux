#import <AppKit/AppKit.h>
#import <objc/runtime.h>
#import <mach-o/dyld.h>
#include <signal.h>

// Loaded only in the disposable app, never installed in either renderer.
static NSPasteboard *board;
static NSPasteboard *testBoard(id self, SEL cmd) {
    if (!board) board = [NSPasteboard pasteboardWithUniqueName];
    return board;
}
static NSString *operation;
static NSRange noRange(void) { return NSMakeRange(NSNotFound,0); }
static void compose(id<NSTextInputClient> client) {
    if ([operation isEqual:@"commit"]) {
        [client insertText:@"漢字" replacementRange:noRange()];
    } else {
        NSString *text = @{@"mark":@"か", @"revise":@"かん", @"cancel-mark":@"み", @"cancel":@""}[operation];
        [client setMarkedText:text selectedRange:NSMakeRange(text.length,0) replacementRange:noRange()];
    }
}
static IMP originalInterpret;
static BOOL interpreted;
static void interpret(id self, SEL cmd, NSArray *events) {
    if (operation) {
        interpreted = YES;
        compose(self);
    } else ((void (*)(id,SEL,id))originalInterpret)(self,cmd,events);
}
static NSString *file(NSString *name) {
    return [@(getenv("MM_INPUT_HOME")) stringByAppendingPathComponent:name];
}
static void step(void) {
    NSDictionary *req = [NSJSONSerialization JSONObjectWithData:[NSData dataWithContentsOfFile:file(@"step.json")] options:0 error:nil];
    NSString *op = req[@"op"];
    id client = NSApp.keyWindow.firstResponder;
    BOOL native = [NSStringFromClass([client class]) containsString:@"DropTerminalView"];
    BOOL matches = [req[@"renderer"] isEqual:@"native"] && native;
    NSString *failure = nil;
    if (!matches || ![client respondsToSelector:@selector(setMarkedText:selectedRange:replacementRange:)]) {
        failure = @"wrong input responder";
    } else if ([op isEqual:@"finish"]) {
        [board releaseGlobally];
        board = nil;
    } else if ([op hasPrefix:@"paste-"]) {
        [testBoard(nil,NULL) clearContents];
        [board setString:req[@"text"] forType:NSPasteboardTypeString];
        NSCAssert([[board stringForType:NSPasteboardTypeString] isEqual:req[@"text"]],@"fixture text changed");
        if (![NSApp sendAction:@selector(paste:) to:client from:nil]) failure = @"paste not handled";
    } else {
        operation = [op isEqual:@"type"] ? nil : op;
        // Substitute just the IME's response to interpretKeyEvents:.
        // Ordinary typing uses the original interpreter.
        if (!originalInterpret) {
            SEL sel = @selector(interpretKeyEvents:);
            Method m = class_getInstanceMethod([client class],sel);
            originalInterpret = method_getImplementation(m);
            if (!class_addMethod([client class],sel,(IMP)interpret,method_getTypeEncoding(m))) abort();
        }
        interpreted = NO;
        NSEvent *key = [NSEvent keyEventWithType:NSEventTypeKeyDown location:NSZeroPoint modifierFlags:0
            timestamp:NSProcessInfo.processInfo.systemUptime windowNumber:NSApp.keyWindow.windowNumber
            context:nil characters:@"a" charactersIgnoringModifiers:@"a" isARepeat:NO keyCode:0];
        [client keyDown:key];
        if (operation && !interpreted) failure = @"IME interpreter not reached";
        operation = nil;
    }
    NSString *library = @"";
    for (uint32_t i = 0; i < _dyld_image_count(); i++) {
        NSString *image = @(_dyld_get_image_name(i));
        if ([image.lastPathComponent isEqual:@"libMoomuxGhostty.dylib"]) library = image;
    }
    NSDictionary *reply = @{@"op":op, @"responder":NSStringFromClass([client class]) ?: @"nil", @"library":library,
        @"error":failure ?: @"", @"sequence":req[@"sequence"],
        @"marked":@(native && !failure && [(id<NSTextInputClient>)client hasMarkedText])};
    [[NSJSONSerialization dataWithJSONObject:reply options:0 error:nil] writeToFile:file(@"ack.json") atomically:YES];
}
__attribute__((constructor)) static void setup(void) {
    unsetenv("DYLD_INSERT_LIBRARIES");
    Method general = class_getClassMethod(NSPasteboard.class,@selector(generalPasteboard));
    method_setImplementation(general,(IMP)testBoard);
    signal(SIGUSR2,SIG_IGN);
    static dispatch_source_t source;
    source = dispatch_source_create(DISPATCH_SOURCE_TYPE_SIGNAL,SIGUSR2,0,dispatch_get_main_queue());
    dispatch_source_set_event_handler(source,^{ step(); });
    dispatch_resume(source);
}
