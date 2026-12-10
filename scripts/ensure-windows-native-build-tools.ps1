#Requires -Version 5.1
param([switch]$Install)

$ErrorActionPreference = 'Stop'
$vswhere = Join-Path ${env:ProgramFiles(x86)} 'Microsoft Visual Studio\Installer\vswhere.exe'
if (-not (Test-Path -LiteralPath $vswhere -PathType Leaf)) {
  throw 'Visual Studio Build Tools 2022 is required to rebuild Windows native modules.'
}
$installPath = (& $vswhere -latest -products * -requires Microsoft.VisualStudio.Component.VC.Tools.x86.x64 -property installationPath).Trim()
if (-not $installPath) { throw 'Visual Studio Build Tools has no x64/x86 C++ toolchain.' }

function Find-SpectreLibrary {
  $toolsRoot = Join-Path $installPath 'VC\Tools\MSVC'
  if (-not (Test-Path -LiteralPath $toolsRoot -PathType Container)) { return $null }
  return Get-ChildItem -LiteralPath $toolsRoot -Directory |
    Sort-Object Name -Descending |
    ForEach-Object { Join-Path $_.FullName 'lib\spectre\x64\libcmt.lib' } |
    Where-Object { Test-Path -LiteralPath $_ -PathType Leaf } |
    Select-Object -First 1
}

$library = Find-SpectreLibrary
if (-not $library -and $Install) {
  $setup = Join-Path ${env:ProgramFiles(x86)} 'Microsoft Visual Studio\Installer\setup.exe'
  if (-not (Test-Path -LiteralPath $setup -PathType Leaf)) { throw 'Visual Studio Installer setup.exe was not found.' }
  & $setup modify --installPath $installPath `
    --add Microsoft.VisualStudio.Component.VC.Runtimes.x86.x64.Spectre `
    --quiet --wait --norestart
  if ($LASTEXITCODE -ne 0) { throw "Visual Studio Installer exited $LASTEXITCODE while adding the Spectre libraries." }
  $library = Find-SpectreLibrary
}
if (-not $library) {
  throw 'MSVC v143 x64/x86 Spectre-mitigated libraries are required. Re-run this script from an elevated shell with -Install.'
}
Write-Host "Windows native build tools ready: $library"
