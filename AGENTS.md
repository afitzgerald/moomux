# Moomux repository guidance

Follow [CONTRIBUTING.md](CONTRIBUTING.md). By default, every change and new
feature must support Mac, iPhone, Android, Windows, and Ubuntu in the same
change. Follow the platform support and verification guidance there.

Mac, iPhone and Android stay at full parity. A user-facing feature or fix ships on
all three in the same change, with a regression test on each. Do not leave one of
the three behind for a later change. The only exception is a capability the
platform does not have, marked **Native** in
[docs/platform-parity.md](docs/platform-parity.md) with the reason.

Windows and Ubuntu follow the Mac. When a change cannot reach them, add or update
their row in docs/platform-parity.md with a plan and a size.
