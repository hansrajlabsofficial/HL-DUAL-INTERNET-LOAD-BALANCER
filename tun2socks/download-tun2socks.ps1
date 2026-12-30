# download-tun2socks.ps1
# Downloads the latest official Windows amd64 release of xjasonlyu/tun2socks
# and extracts tun2socks.exe into this folder.

$ErrorActionPreference = "Stop"
$GitHubApi = "https://api.github.com/repos/xjasonlyu/tun2socks/releases/latest"
$headers = @{ "User-Agent" = "Dual-Internet-Load-Balancer" }

Write-Host "Fetching latest tun2socks release from GitHub..." -ForegroundColor Cyan

try {
    $release = Invoke-RestMethod -Uri $GitHubApi -Headers $headers -Method Get -TimeoutSec 30
    $asset = $release.assets | Where-Object { $_.name -match 'windows-amd64\.zip$' } | Select-Object -First 1

    if (-not $asset) {
        throw "Could not find windows-amd64.zip asset in latest release."
    }

    $zipPath = Join-Path $PSScriptRoot $asset.name
    Write-Host "Downloading $($asset.name)..." -ForegroundColor Green
    Invoke-WebRequest -Uri $asset.browser_download_url -Headers $headers -OutFile $zipPath -TimeoutSec 60

    $extractDir = Join-Path $PSScriptRoot "_tmp_extract"
    if (Test-Path $extractDir) { Remove-Item -Recurse -Force $extractDir }
    Expand-Archive -Path $zipPath -DestinationPath $extractDir -Force

    $exe = Get-ChildItem -Path $extractDir -Filter "*.exe" -Recurse | Select-Object -First 1
    if (-not $exe) {
        throw "No .exe found inside downloaded archive."
    }

    $destExe = Join-Path $PSScriptRoot "tun2socks.exe"
    Move-Item -Path $exe.FullName -Destination $destExe -Force
    Remove-Item -Recurse -Force $extractDir -ErrorAction SilentlyContinue
    Remove-Item -Force $zipPath -ErrorAction SilentlyContinue

    Write-Host "OK: tun2socks.exe saved to $destExe" -ForegroundColor Green
    Write-Host "Next: download wintun.dll (amd64) from https://www.wintun.net/ and place it beside tun2socks.exe." -ForegroundColor Yellow
} catch {
    Write-Host "ERROR: $_" -ForegroundColor Red
    Write-Host "Direct download link: https://github.com/xjasonlyu/tun2socks/releases/latest" -ForegroundColor Yellow
    exit 1
}
