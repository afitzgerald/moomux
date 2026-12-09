# Runs run.ps1 in the signed-in desktop session and waits for it. The UI checks need that
# session: a process started over SSH has no desktop. A scheduled task with "Run only when user
# is logged on" starts in the session, and this script reports the checks' exit code.
param([string]$Out = (Join-Path $HOME 'device-checks-out'), [int]$TimeoutMinutes = 30, [string]$Remote = '')
$ErrorActionPreference = 'Stop'
if (-not (quser 2>$null)) {
    throw 'No signed-in desktop session. Check the VM console: limactl screenshot moomux-windows -o <png>'
}
Remove-Item $Out -Recurse -Force -ErrorAction SilentlyContinue
New-Item -ItemType Directory -Force $Out | Out-Null
$name = 'moomux-device-checks'
# Not $env:USERDOMAIN: an SSH session sets it to WORKGROUP, which maps to no account.
$user = [Security.Principal.WindowsIdentity]::GetCurrent().Name
$action = New-ScheduledTaskAction -Execute 'powershell.exe' -Argument ('-NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden ' +
    "-File `"$(Join-Path $PSScriptRoot 'run.ps1')`" -Out `"$Out`"" + $(if ($Remote) { " -Remote $Remote" } else { '' }))
$principal = New-ScheduledTaskPrincipal -UserId $user -LogonType Interactive -RunLevel Highest
$settings = New-ScheduledTaskSettingsSet -ExecutionTimeLimit (New-TimeSpan -Minutes $TimeoutMinutes)
Register-ScheduledTask $name -Action $action -Principal $principal -Settings $settings -Force | Out-Null
Start-ScheduledTask $name
$started = Get-Date
$deadline = $started.AddMinutes($TimeoutMinutes)
$exit = Join-Path $Out 'exit-code.txt'
while (-not (Test-Path $exit) -and (Get-Date) -lt $deadline) {
    # A task that is Ready again after 30 s has ended, with or without an exit file.
    if ((Get-Date) -gt $started.AddSeconds(30) -and (Get-ScheduledTask $name).State -eq 'Ready') { break }
    Start-Sleep 5
}
Unregister-ScheduledTask $name -Confirm:$false
if (-not (Test-Path $exit)) { throw "The checks did not finish (see $Out)" }
exit ([int](Get-Content $exit))
