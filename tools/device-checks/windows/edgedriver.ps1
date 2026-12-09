# Downloads the msedgedriver that matches the installed WebView2 Runtime into -Dir (default
# $env:RUNNER_TEMP\edgedriver) and adds it to the job's PATH when run by GitHub Actions. It picks
# the Arm64 driver on an Arm64 machine and skips the download when -Dir already has this version.
param([string]$Dir = (Join-Path $env:RUNNER_TEMP 'edgedriver'))
$ErrorActionPreference = 'Stop'
$key = 'HKLM:\SOFTWARE\WOW6432Node\Microsoft\EdgeUpdate\Clients\{F3017226-FE2A-4295-8BDF-00C3A9A7E4C5}'
$version = (Get-ItemProperty -Path $key -ErrorAction SilentlyContinue).pv
if (-not $version) {
    $version = (Get-ChildItem 'C:\Program Files (x86)\Microsoft\EdgeWebView\Application' -Directory |
        Where-Object Name -match '^\d+\.' | Sort-Object { [version]$_.Name } | Select-Object -Last 1).Name
}
Write-Output "WebView2 Runtime $version"
$driver = Join-Path $Dir 'msedgedriver.exe'
if ((Test-Path $driver) -and ((& $driver --version) -match [regex]::Escape($version))) {
    Write-Output "msedgedriver $version is already in $Dir"
} else {
    $arch = if ($env:PROCESSOR_ARCHITECTURE -eq 'ARM64') { 'arm64' } else { 'win64' }
    New-Item -ItemType Directory -Force $Dir | Out-Null
    $zip = Join-Path $Dir 'edgedriver.zip'
    $ok = $false
    foreach ($base in 'https://msedgedriver.microsoft.com', 'https://msedgedriver.azureedge.net') {
        try {
            Invoke-WebRequest "$base/$version/edgedriver_$arch.zip" -OutFile $zip -UseBasicParsing
            $ok = $true
            break
        } catch { Write-Output "$base failed: $_" }
    }
    if (-not $ok) { throw "No msedgedriver $version" }
    Expand-Archive $zip -DestinationPath $Dir -Force
    & $driver --version
}
if ($env:GITHUB_PATH) { Add-Content $env:GITHUB_PATH $Dir }
