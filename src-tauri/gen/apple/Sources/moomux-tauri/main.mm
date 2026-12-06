#include "bindings/bindings.h"
#include <stdint.h>
using ReadReply = void (*)(uintptr_t, const uint8_t *, intptr_t);
using PhoneRead = void (*)(const char *, uintptr_t, ReadReply);
extern "C" void moomux_refresh_read(const char *, uintptr_t, ReadReply);
using PhoneApply = bool (*)(const char *, const uint8_t *, intptr_t);
extern "C" bool moomux_refresh_apply(const char *, const uint8_t *, intptr_t);
using PhoneOnScreen = void (*)(bool);
extern "C" void moomux_refresh_on_screen(bool);
using PhoneTap = void (*)(const uint8_t *, intptr_t, const uint8_t *, intptr_t);
extern "C" void moomux_notification_tap(const uint8_t *, intptr_t, const uint8_t *, intptr_t);
extern "C" void moomux_register_phone_refresh(PhoneRead, PhoneApply, PhoneOnScreen, PhoneTap);

int main(int argc, char * argv[]) {
    moomux_register_phone_refresh(moomux_refresh_read, moomux_refresh_apply, moomux_refresh_on_screen,
                                  moomux_notification_tap);
	ffi::start_app();
	return 0;
}
