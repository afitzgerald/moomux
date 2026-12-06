# Downloads the msedgedriver that matches the installed WebView2 Runtime into $env:RUNNER_TEMP\edgedriver
# and adds it to the job's PATH.
$ErrorActionPreference = 'Stop'
$key = 'HKLM:\SOFTWARE\WOW6432Node\Microsoft\EdgeUpdate\Clients\{F3017226-FE2A-4295-8BDF-00C3A9A7E4C5}'
$version = (Get-ItemProperty -Path $key -ErrorAction SilentlyContinue).pv
if (-not $version) {
    $version = (Get-ChildItem 'C:\Program Files (x86)\Microsoft\EdgeWebView\Application' -Directory |
        Where-Object Name -match '^\d+\.' | Sort-Object { [version]$_.Name } | Select-Object -Last 1).Name
}
Write-Output "WebView2 Runtime $version"
$dir = Join-Path $env:RUNNER_TEMP 'edgedriver'
New-Item -ItemType Directory -Force $dir | Out-Null
$zip = Join-Path $dir 'edgedriver.zip'
$ok = $false
foreach ($base in 'https://msedgedriver.microsoft.com', 'https://msedgedriver.azureedge.net') {
    try {
        Invoke-WebRequest "$base/$version/edgedriver_win64.zip" -OutFile $zip -UseBasicParsing
        $ok = $true
        break
    } catch { Write-Output "$base failed: $_" }
}
if (-not $ok) { throw "No msedgedriver $version" }
Expand-Archive $zip -DestinationPath $dir -Force
& (Join-Path $dir 'msedgedriver.exe') --version
Add-Content $env:GITHUB_PATH $dir
