# Lets WebDriver reach the app's WebView2: a policy adds the DevTools port for moomux-tauri.exe
# only. wry always sets AdditionalBrowserArguments, which beats msedgedriver's
# WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS, so the port never opens without it. Needs an
# administrator (HKLM). The windows-device-checks workflow runs the same loop inline.
$ErrorActionPreference = 'Stop'
foreach ($root in 'HKLM:', 'HKCU:') {
    $key = "$root\Software\Policies\Microsoft\Edge\WebView2\AdditionalBrowserArguments"
    New-Item -Path $key -Force | Out-Null
    New-ItemProperty -Path $key -Name 'moomux-tauri.exe' -Value '--remote-debugging-port=0' -PropertyType String -Force | Out-Null
}
