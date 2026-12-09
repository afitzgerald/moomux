# Runs checks.py in the signed-in desktop session (task.ps1 starts it as a scheduled task). Writes
# the log and `exit-code.txt` to -Out, and the exit code tells task.ps1 whether a check failed.
param([Parameter(Mandatory)][string]$Out, [string]$Remote = '')
$root = Join-Path $HOME 'moomux'
$env:PATH = "$root\bin;$env:PATH"
Set-Location $root
& (Join-Path $HOME 'python\python.exe') -u tools/device-checks/windows/checks.py $Out $(if ($Remote) { '--remote'; $Remote }) 2>&1 |
    ForEach-Object { $_; Add-Content (Join-Path $Out 'checks.log') $_ -Encoding utf8 }
Set-Content (Join-Path $Out 'exit-code.txt') $LASTEXITCODE
