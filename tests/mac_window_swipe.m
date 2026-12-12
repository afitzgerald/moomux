#import "../src-tauri/src/mac_window_swipe.h"
#include <assert.h>

int main(void) {
    MoomuxWindowSwipe swipe = {0};
    int delta;
    assert(!MoomuxScroll(&swipe, 0, 0, YES, -100, 0, &delta));
    assert(!MoomuxScroll(&swipe, NSEventPhaseBegan, 0, YES, -30, 16, &delta));
    assert(!MoomuxScroll(&swipe, NSEventPhaseChanged, 0, YES, -30, -16, &delta));
    assert(!MoomuxScroll(&swipe, NSEventPhaseEnded, 0, YES, 0, 0, &delta));
    assert(!MoomuxScroll(&swipe, 0, NSEventPhaseChanged, YES, -200, 0, &delta));
    assert(!MoomuxScroll(&swipe, NSEventPhaseBegan, 0, YES, -59, 0, &delta));
    assert(MoomuxScroll(&swipe, NSEventPhaseChanged, 0, YES, -1, 0, &delta) && delta == 1);
    assert(MoomuxScroll(&swipe, NSEventPhaseChanged, 0, YES, -60, 0, &delta) && delta == 0);
    assert(MoomuxScroll(&swipe, NSEventPhaseEnded, 0, YES, 0, 0, &delta) && delta == 0);
    assert(MoomuxScroll(&swipe, 0, NSEventPhaseChanged, YES, -120, 0, &delta) && delta == 0);
    assert(!MoomuxScroll(&swipe, 0, 0, YES, 100, 0, &delta));
    assert(MoomuxScroll(&swipe, NSEventPhaseBegan, 0, NO, -60, 0, &delta) && delta == -1);
    puts("[1,-1]");
}
