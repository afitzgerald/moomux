#include "bindings/bindings.h"
#include <stdint.h>
using ReadReply = void (*)(uintptr_t, const uint8_t *, intptr_t);
using PhoneRead = void (*)(const char *, uintptr_t, ReadReply);
extern "C" void moomux_refresh_read(const char *, uintptr_t, ReadReply);
using PhoneTap = void (*)(const uint8_t *, intptr_t, const uint8_t *, intptr_t);
extern "C" void moomux_notification_tap(const uint8_t *, intptr_t, const uint8_t *, intptr_t);
extern "C" void moomux_register_phone_refresh(PhoneRead, PhoneTap);

int main(int argc, char * argv[]) {
    moomux_register_phone_refresh(moomux_refresh_read, moomux_notification_tap);
	ffi::start_app();
	return 0;
}
