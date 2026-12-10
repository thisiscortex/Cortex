# Create the checksum declaration required by offline/local installer runs.
[CmdletBinding()]
param(
  [Parameter(Mandatory = $true)][string]$Directory,
  [ValidateSet('cortex', 'w3i')][string]$ProductId = 'cortex',
  [ValidateSet('x64', 'arm64')][string]$Arch = 'x64'
)
$ErrorActionPreference = 'Stop'
$root = Split-Path $PSScriptRoot -Parent
$profile = Get-Content -LiteralPath (Join-Path $root "products\$ProductId\profile.json") -Raw | ConvertFrom-Json
$zip = if ($Arch -eq 'x64') { $profile.release.windowsX64Artifact } else { "$($profile.productName)-win-$Arch.zip" }
$checksums = [ordered]@{}
foreach ($name in @($zip, 'support.tar.gz', 'install.ps1')) {
  $checksums[$name] = (Get-FileHash -LiteralPath (Join-Path $Directory $name) -Algorithm SHA256).Hash.ToLowerInvariant()
}
$checksums | ConvertTo-Json | Set-Content -LiteralPath (Join-Path $Directory 'installer-artifacts.json') -Encoding UTF8
Write-Host "Wrote installer-artifacts.json for $ProductId/$Arch."
