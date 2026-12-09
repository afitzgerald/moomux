# Installs what the checks need on a Windows 11 Arm64 guest (windows/lima.sh runs it over SSH):
# the Visual C++ Redistributable (the cross-built app and tauri-driver link it), Python, the
# msedgedriver that matches the WebView2 Runtime, and the WebView2 policy. Each step is skipped
# when it is already done. Needs an administrator, for the redistributable and the policy.
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
$root = Join-Path $HOME 'moomux'
$python = Join-Path $HOME 'python\python.exe'
$tmp = Join-Path $env:TEMP 'moomux-provision'
New-Item -ItemType Directory -Force $tmp | Out-Null

function Install-Download($url, $arguments) {
    $file = Join-Path $tmp ([IO.Path]::GetFileName(([uri]$url).AbsolutePath))
    Invoke-WebRequest $url -OutFile $file -UseBasicParsing
    # 3010: installed, a restart is pending. The checks do not need it.
    $code = (Start-Process $file -ArgumentList $arguments -Wait -PassThru).ExitCode
    if ($code -notin 0, 3010) { throw "$url exited with $code" }
}

$vc = Get-ItemProperty 'HKLM:\SOFTWARE\Microsoft\VisualStudio\14.0\VC\Runtimes\ARM64' -ErrorAction SilentlyContinue
if ($vc.Installed -ne 1) {
    Install-Download 'https://aka.ms/vs/17/release/vc_redist.arm64.exe' '/install /quiet /norestart'
}
if (-not (Test-Path $python)) {
    Install-Download 'https://www.python.org/ftp/python/3.13.1/python-3.13.1-arm64.exe' `
        "/quiet InstallAllUsers=0 TargetDir=`"$(Split-Path $python)`" Include_launcher=0 Include_test=0 Include_doc=0 PrependPath=0"
}
& $python --version
& (Join-Path $PSScriptRoot 'edgedriver.ps1') -Dir (Join-Path $root 'bin')
& (Join-Path $PSScriptRoot 'policy.ps1')
# Lima's template signs the user in on the console once, at first boot (AutoLogon LogonCount 1),
# and then changes the password to a random one it keeps in ~\password.txt. The checks need a
# signed-in desktop, so after a reboot sign in again on its own. The password sits in the
# registry in clear text: fine for a throwaway VM, not for a machine you care about.
$logon = 'HKLM:\SOFTWARE\Microsoft\Windows NT\CurrentVersion\Winlogon'
$secret = Join-Path $HOME 'password.txt'
$passwordless = 'HKLM:\SOFTWARE\Microsoft\Windows NT\CurrentVersion\PasswordLess\Device'
if ((Test-Path $secret) -and (Get-ItemProperty $logon).AutoAdminLogon -ne '1') {
    # Windows resets AutoAdminLogon at boot while passwordless sign-in is on (Windows 11's default).
    Set-ItemProperty $passwordless DevicePasswordLessBuildVersion 0 -Type DWord
    Set-ItemProperty $logon AutoAdminLogon '1'
    Set-ItemProperty $logon DefaultUserName $env:USERNAME
    Set-ItemProperty $logon DefaultPassword (Get-Content $secret -Raw).Trim()
}
