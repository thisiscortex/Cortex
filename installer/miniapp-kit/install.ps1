# Mini app installer (Windows), published beside the installer of every release.
#
#   $env:MINIAPP_PUBLIC_REPO='<owner>/<repo>'; $env:MINIAPP_VERSION='<tag>'; irm https://github.com/<owner>/<repo>/releases/download/<tag>/install.ps1 | iex
#
# Downloads the release's Windows installer and runs it silently.
# Env: MINIAPP_PUBLIC_REPO (owner/name), MINIAPP_VERSION (tag, default latest).

$ErrorActionPreference = 'Stop'
$repo = $env:MINIAPP_PUBLIC_REPO
$version = if ($env:MINIAPP_VERSION) { $env:MINIAPP_VERSION } else { 'latest' }
if ($repo -notmatch '^[A-Za-z0-9._-]+/[A-Za-z0-9._-]+$') { throw 'Set MINIAPP_PUBLIC_REPO to owner/name.' }
if ($version -notmatch '^[A-Za-z0-9._-]+$') { throw 'Invalid MINIAPP_VERSION.' }

$api = "https://api.github.com/repos/$repo/releases"
$url = if ($version -eq 'latest') { "$api/latest" } else { "$api/tags/$version" }
Write-Host "Finding the release..."
$release = Invoke-RestMethod -Uri $url -Headers @{ Accept = 'application/vnd.github+json' }
$asset = $release.assets | Where-Object { $_.name -match '-win-x64\.exe$' } | Select-Object -First 1
if (-not $asset) { throw 'This release has no Windows installer.' }

$file = Join-Path ([System.IO.Path]::GetTempPath()) $asset.name
Write-Host "Downloading $($asset.name)..."
Invoke-WebRequest -Uri $asset.browser_download_url -OutFile $file
Write-Host "Installing..."
Start-Process -FilePath $file -ArgumentList '/S' -Wait
Remove-Item $file -Force -ErrorAction SilentlyContinue
Write-Host "Installed $($asset.name)."
