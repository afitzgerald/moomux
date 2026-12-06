param([string]$Python, [string]$Opener, [string]$Log)
# Checks E and H (docs/device-checks.md): for this user only, points the open command of the
# classes Windows opens https, http and .png with at the logging stub (opener.py), and registers
# a mergeright: URL handler with it. A launch through ShellExecute then reaches the stub, not a
# browser or an image viewer. Prints what it found and changed.
$ErrorActionPreference = 'Stop'
$Command = "`"$Python`" `"$Opener`" `"$Log`" `"%1`""
$classes = 'HKCU:\Software\Classes'
function Set-Open($progId) {
    $key = "$classes\$progId\shell\open\command"
    New-Item $key -Force | Out-Null
    Set-ItemProperty $key -Name '(default)' -Value $Command
}
foreach ($name in 'https', 'http', '.png') {
    $choice = if ($name.StartsWith('.')) {
        "HKCU:\Software\Microsoft\Windows\CurrentVersion\Explorer\FileExts\$name"
    } else {
        "HKCU:\Software\Microsoft\Windows\Shell\Associations\UrlAssociations\$name"
    }
    $progId = $null
    foreach ($key in 'UserChoiceLatest', 'UserChoiceLatest\ProgId', 'UserChoice') {
        if (-not $progId) { $progId = (Get-ItemProperty "$choice\$key" -ErrorAction SilentlyContinue).ProgId }
    }
    $source = 'user choice'
    if (-not $progId) {
        $source = 'class default'
        $progId = if ($name.StartsWith('.')) {
            (Get-ItemProperty "Registry::HKEY_CLASSES_ROOT\$name" -ErrorAction SilentlyContinue).'(default)'
        } else { $name }
    }
    if (-not $progId) {
        $source = 'new class'
        $progId = 'MoomuxCheck.Image'
        New-Item "$classes\$name" -Force | Out-Null
        Set-ItemProperty "$classes\$name" -Name '(default)' -Value $progId
    }
    $before = (Get-ItemProperty "Registry::HKEY_CLASSES_ROOT\$progId\shell\open\command" -ErrorAction SilentlyContinue)
    Set-Open $progId
    "$name -> $progId ($source); open command was: $($before.'(default)') $($before.DelegateExecute)"
}
Add-Type -Namespace Check -Name Shell -MemberDefinition @'
[DllImport("shell32.dll")] public static extern void SHChangeNotify(int e, uint f, IntPtr a, IntPtr b);
'@
function Test-Open($target) {
    # Opens $target as the app does and waits for the stub's log to grow. A failed open can leave
    # Windows' "How do you want to open this file?" dialog, which would take the keyboard.
    [Check.Shell]::SHChangeNotify(0x08000000, 0, [IntPtr]::Zero, [IntPtr]::Zero)
    $count = if (Test-Path $Log) { @(Get-Content $Log).Count } else { 0 }
    Start-Process rundll32 -ArgumentList "url.dll,FileProtocolHandler `"$target`""
    for ($i = 0; $i -lt 20; $i++) {
        Start-Sleep -Milliseconds 500
        if ((Test-Path $Log) -and @(Get-Content $Log).Count -gt $count) { return $true }
    }
    Stop-Process -Name OpenWith -Force -ErrorAction SilentlyContinue
    $false
}
$image = Join-Path $env:TEMP 'handler-selftest.png'
Set-Content $image 'not an image'
if (Test-Open $image) { '.png self-test: reaches the stub' } else {
    # The runner's image class may have no working open verb (no Paint). Drop the user choice
    # so the extension's own class, set here, decides.
    reg query 'HKCR\.png' /s
    $fileExts = 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Explorer\FileExts\.png'
    foreach ($key in 'UserChoiceLatest', 'UserChoice') {
        Remove-Item "$fileExts\$key" -Recurse -Force -ErrorAction SilentlyContinue
    }
    New-Item "$classes\.png" -Force | Out-Null
    Set-ItemProperty "$classes\.png" -Name '(default)' -Value 'MoomuxCheck.Image'
    Set-Open 'MoomuxCheck.Image'
    ".png self-test after dropping the user choice: $(if (Test-Open $image) { 'reaches the stub' } else { 'FAILS' })"
}
New-Item "$classes\mergeright" -Force | Out-Null
Set-ItemProperty "$classes\mergeright" -Name '(default)' -Value 'URL:MergeRight check'
Set-ItemProperty "$classes\mergeright" -Name 'URL Protocol' -Value ''
Set-Open 'mergeright'
'mergeright -> registered'
