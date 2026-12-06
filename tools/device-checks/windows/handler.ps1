param([string]$Python, [string]$Opener, [string]$Log)
# Checks E and H (docs/device-checks.md): for this user only, points the open command of the
# classes Windows opens https and http with at the logging stub (opener.py), and registers a
# mergeright: URL handler with it. A launch through ShellExecute then reaches the stub, not a
# browser. Prints what it found and changed. Images: see checks.py, the runner has no app for them.
$ErrorActionPreference = 'Stop'
$Command = "`"$Python`" `"$Opener`" `"$Log`" `"%1`""
$classes = 'HKCU:\Software\Classes'
function Set-Open($progId) {
    $key = "$classes\$progId\shell\open\command"
    New-Item $key -Force | Out-Null
    Set-ItemProperty $key -Name '(default)' -Value $Command
}
foreach ($name in 'https', 'http') {
    $choice = "HKCU:\Software\Microsoft\Windows\Shell\Associations\UrlAssociations\$name"
    $progId = $null
    foreach ($key in 'UserChoiceLatest', 'UserChoiceLatest\ProgId', 'UserChoice') {
        if (-not $progId) { $progId = (Get-ItemProperty "$choice\$key" -ErrorAction SilentlyContinue).ProgId }
    }
    $source = 'user choice'
    if (-not $progId) {
        $source = 'protocol class'
        $progId = $name
    }
    $before = (Get-ItemProperty "Registry::HKEY_CLASSES_ROOT\$progId\shell\open\command" -ErrorAction SilentlyContinue)
    Set-Open $progId
    "$name -> $progId ($source); open command was: $($before.'(default)') $($before.DelegateExecute)"
}
New-Item "$classes\mergeright" -Force | Out-Null
Set-ItemProperty "$classes\mergeright" -Name '(default)' -Value 'URL:MergeRight check'
Set-ItemProperty "$classes\mergeright" -Name 'URL Protocol' -Value ''
Set-Open 'mergeright'
'mergeright -> registered'
