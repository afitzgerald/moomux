#import <AppKit/AppKit.h>
#import <WebKit/WebKit.h>

void moomux_choose_project_folder(void *webview, void *context,
                                  void (*reply)(void *, const char *, bool)) {
    NSWindow *window = ((__bridge WKWebView *)webview).window;
    if (!window || window.attachedSheet) {
        reply(context, NULL, false);
        return;
    }
    NSOpenPanel *panel = [NSOpenPanel openPanel];
    panel.canChooseDirectories = YES;
    panel.canChooseFiles = NO;
    panel.allowsMultipleSelection = NO;
    panel.prompt = @"Choose";
    [panel beginSheetModalForWindow:window completionHandler:^(NSModalResponse response) {
        NSString *path = response == NSModalResponseOK ? panel.URL.path.stringByAbbreviatingWithTildeInPath : nil;
        reply(context, path.UTF8String, true);
    }];
}
