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
New-Item "$classes\mergeright" -Force | Out-Null
Set-ItemProperty "$classes\mergeright" -Name '(default)' -Value 'URL:MergeRight check'
Set-ItemProperty "$classes\mergeright" -Name 'URL Protocol' -Value ''
Set-Open 'mergeright'
'mergeright -> registered'
