#import <UIKit/UIKit.h>

// A tap under the finger as the chat's mic starts (medium) and stops (light)
// listening, as messaging apps do. UIKit feedback runs on the main thread.
void moomux_haptic(bool release) {
    dispatch_async(dispatch_get_main_queue(), ^{
        UIImpactFeedbackStyle style = release ? UIImpactFeedbackStyleLight : UIImpactFeedbackStyleMedium;
        [[[UIImpactFeedbackGenerator alloc] initWithStyle:style] impactOccurred];
    });
}
