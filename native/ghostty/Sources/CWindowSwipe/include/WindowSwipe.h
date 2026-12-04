#pragma once
#include <AppKit/AppKit.h>
#include <math.h>

typedef struct {
    BOOL tracking, switched;
    double horizontal, vertical;
} MoomuxWindowSwipe;

// A consumed tail (including momentum) returns YES with delta zero.
static inline BOOL MoomuxScroll(MoomuxWindowSwipe *s, NSEventPhase phase,
    NSEventPhase momentum, BOOL inverted, double dx, double dy, int *delta) {
    *delta = 0;
    if (phase == NSEventPhaseBegan || (!phase && !momentum)) {
        *s = (MoomuxWindowSwipe){ .tracking = phase == NSEventPhaseBegan };
    }
    if (s->switched) return YES;
    if (!s->tracking || (phase != NSEventPhaseBegan && phase != NSEventPhaseChanged)) {
        s->tracking = NO;
        return NO;
    }
    s->horizontal += inverted ? dx : -dx;
    s->vertical += fabs(dy);
    if (fabs(s->horizontal) < 60 || fabs(s->horizontal) <= 2 * s->vertical) return NO;
    s->switched = YES;
    *delta = s->horizontal < 0 ? 1 : -1;
    return YES;
}
