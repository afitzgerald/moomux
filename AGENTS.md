# Moomux repository guidance

Follow [CONTRIBUTING.md](CONTRIBUTING.md). By default, every change and new
feature must support Mac, iPhone, Android, Windows, and Ubuntu in the same
change. Follow the platform support and verification guidance there.

Mac, iPhone and Android stay at full parity. A user-facing feature or fix ships on
all three in the same change, with a regression test on each. Do not leave one of
the three behind for a later change. The only exception is a capability the
platform does not have, marked **Native** in
[docs/platform-parity.md](docs/platform-parity.md) with the reason.

Share code first. Put behavior in the shared web UI (`ui/`) or in Rust that compiles for
every target, and branch on the platform only where it really differs. When two platforms
need the same native logic, share one implementation (for example `refresh_ledger.rs` for
both phones' notification rules) instead of copying it. Treat a per-platform copy of shared
logic as a bug to fix.

Windows and Ubuntu follow the Mac. When a change cannot reach them, add or update
their row in docs/platform-parity.md with a plan and a size.
