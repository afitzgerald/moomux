# Device probes

Set `DEVICE_UDID` to the test iPhone's hardware UDID. The observer also needs
`DEVICE_ID`, its CoreDevice identifier. `xcrun devicectl list devices` shows
both.

From the repository root, build and signature-check the physical runner:

```sh
python3 tests/device/refresh.py
```

With the provisioned test **iPhone** connected to Xcode and
unlocked, run the background-refresh check:

```sh
python3 tests/device/refresh.py --run
```

This uses the development-signed, debugger-attachable Moomux already
installed on the phone. It is not a TestFlight test. The fresh UI-test
runner contains the rotation probe as well, but this command selects only
the refresh test. It saves its build, logs, and (on execution) `.xcresult`
in a new `.build/apple-parallel/device-rotation-test/refresh-*` folder.

The wrapper starts both XCTest and its Mac observer. By default the observer
checks the installed app against `install.json` and `unpacked/Payload` in
`.build/apple-checkpoint/rotation-device-development/`. A new install needs
its corresponding `DEVICE_DEV_INSTALL_DIR`; a path, image UUID or code
signature mismatch stops observation. Xcode needs permission to debug the
development-signed app on the phone. Errors reading the runner’s container or
attaching LLDB are observation failures, not evidence of an empty scheduler.

The test needs **no saved computers** in Moomux and no pre-existing pending
Moomux refresh. It must not remove an existing computer to create these
conditions. Use a disposable, empty Moomux installation if needed. Leave
the app’s background-refresh permission in its normal state; if iOS declines
the submission, that is a test failure, not a successful pending request.

The UI test pairs an on-phone loopback core, backgrounds Moomux so its normal
`didEnterBackground` observer submits the request, and returns to Moomux. A
read-only debugger probe queries `BGTaskScheduler` **in the Moomux process**;
querying the UI-test process would return that runner’s requests instead.
After observing the pending `BGAppRefreshTaskRequest`, the UI test forgets
the fixture through Moomux and checks the same scheduler again. A passing
result requires three distinct, ordered observations (absent → present →
absent), the fixture Watch, no terminal attachment, and no input bytes.
Submission alone, mocked scheduler callbacks, an empty response from the
wrong process, a skipped test, and an unavailable device are not passes.

This does not establish opportunistic execution, a notification or a badge.
