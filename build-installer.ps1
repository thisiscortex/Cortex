# Build an unsigned Windows installer with a reviewed, embedded payload.
# Optional signing credentials retain the existing SIGN_* interface.
[CmdletBinding()]
param(
  [ValidateSet('win-x64', 'win-arm64')][string]$Arch = 'win-x64',
  [ValidateSet('cortex', 'w3i')][string]$ProductId = $(if ($env:APP_PRODUCT_ID) { $env:APP_PRODUCT_ID } else { 'w3i' })
)
$ErrorActionPreference = 'Stop'
$Here = $PSScriptRoot
$profilePath = Join-Path $Here "products\$ProductId\profile.json"
$profile = Get-Content -LiteralPath $profilePath -Raw | ConvertFrom-Json
$installerNames = @{ cortex = 'Cortex AI Installer'; w3i = 'W3I Installer' }
$appName = $installerNames[$profile.id]
if (-not $appName) { throw 'Unsupported installer product profile.' }
$installSource = if ($env:CORTEX_INSTALL_SCRIPT) { $env:CORTEX_INSTALL_SCRIPT } else { Join-Path $Here 'install.ps1' }
function Assert-UnpinnedInstallerSource([string]$Path) {
  $tokens = $null; $parseErrors = $null
  $sourceAst = [Management.Automation.Language.Parser]::ParseFile($Path, [ref]$tokens, [ref]$parseErrors)
  if ($parseErrors.Count) { throw "Installer payload has PowerShell syntax errors: $Path" }
  $pin = $sourceAst.Find({
    param($node)
    $node -is [Management.Automation.Language.AssignmentStatementAst] -and
      $node.Left.Extent.Text -match '^\$env:CORTEX_(VERSION|LOCAL_DIR)$'
  }, $true)
  if ($pin) { throw 'Graphical installer payload must resolve the latest release; embedded version/offline pins are forbidden.' }
}
Assert-UnpinnedInstallerSource $installSource
$project = Join-Path $Here 'installer-win\Cortex.Installer.csproj'
$buildRoot = Join-Path $Here ("installer-win\obj\branded-" + [Guid]::NewGuid().ToString('N'))
$payloadDir = Join-Path $buildRoot 'payload'
$publishDir = Join-Path $buildRoot 'publish'
$outDir = Join-Path $Here 'dist-win'
if (-not (Get-Command dotnet -ErrorAction SilentlyContinue)) { throw 'The .NET 8 SDK is required.' }
try {
  New-Item -ItemType Directory -Force -Path $payloadDir | Out-Null
  Copy-Item -LiteralPath $installSource -Destination (Join-Path $payloadDir 'install.ps1')
  Copy-Item -LiteralPath (Join-Path $Here 'setup.ps1') -Destination (Join-Path $payloadDir 'setup.ps1')
  Copy-Item -LiteralPath $profilePath -Destination (Join-Path $payloadDir 'product-profile.json')
  # Cortex Builder builds this installer for a user's own distribution
  # repository; the checked-in profile names the official one.
  if ($env:CORTEX_INSTALLER_DISTRIBUTION_REPO) {
    if ($env:CORTEX_INSTALLER_DISTRIBUTION_REPO -notmatch '^[A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+$') { throw 'CORTEX_INSTALLER_DISTRIBUTION_REPO must be owner/repo' }
    $embedded = Get-Content -LiteralPath (Join-Path $payloadDir 'product-profile.json') -Raw | ConvertFrom-Json
    $embedded.release.distributionRepository = $env:CORTEX_INSTALLER_DISTRIBUTION_REPO
    [IO.File]::WriteAllText((Join-Path $payloadDir 'product-profile.json'), ($embedded | ConvertTo-Json -Depth 20), [Text.UTF8Encoding]::new($false))
  }
  $hashes = [ordered]@{}
  foreach ($name in @('install.ps1', 'setup.ps1', 'product-profile.json')) {
    $hashes[$name] = (Get-FileHash -LiteralPath (Join-Path $payloadDir $name) -Algorithm SHA256).Hash.ToLowerInvariant()
  }
  $hashes | ConvertTo-Json | Set-Content -LiteralPath (Join-Path $payloadDir 'payload-sha256.json') -Encoding UTF8
  Write-Host "Publishing $appName ($Arch) with bundled installer scripts..."
  & dotnet publish $project -c Release -r $Arch --self-contained true `
    "-p:AssemblyName=$appName" "-p:Product=$appName" "-p:InstallerPayloadDir=$payloadDir" `
    -p:PublishSingleFile=true -o $publishDir
  if ($LASTEXITCODE -ne 0) { throw 'dotnet publish failed' }
  New-Item -ItemType Directory -Force -Path $outDir | Out-Null
  $outExe = Join-Path $outDir "$appName.exe"
  Copy-Item -LiteralPath (Join-Path $publishDir "$appName.exe") -Destination $outExe -Force
  $timestamp = if ($env:SIGN_TIMESTAMP) { $env:SIGN_TIMESTAMP } else { 'http://timestamp.digicert.com' }
  $signTool = Get-Command signtool.exe -ErrorAction SilentlyContinue
  $signed = $false
  if ($env:SIGN_PFX -or $env:SIGN_THUMBPRINT) {
    if (-not $signTool) { throw 'Signing credentials supplied but SignTool is unavailable.' }
    if ($env:SIGN_PFX) {
      & $signTool.Source sign /fd SHA256 /f $env:SIGN_PFX /p $env:SIGN_PFX_PASS /tr $timestamp /td SHA256 $outExe
    } else {
      & $signTool.Source sign /fd SHA256 /sha1 $env:SIGN_THUMBPRINT /tr $timestamp /td SHA256 $outExe
    }
    if ($LASTEXITCODE -ne 0) { throw 'Installer signing failed.' }
    & $signTool.Source verify /pa $outExe
    if ($LASTEXITCODE -ne 0) { throw 'Installer signature verification failed.' }
    $signed = $true
  } else {
    Write-Host 'Unsigned build. Windows publisher/reputation warnings may still appear.'
  }
  [ordered]@{
    productId = $ProductId; file = "$appName.exe"
    releaseSelection = 'latest-complete-stable-windows'
    releaseRepository = if ($env:CORTEX_INSTALLER_DISTRIBUTION_REPO) { $env:CORTEX_INSTALLER_DISTRIBUTION_REPO } else { $profile.release.distributionRepository }
    sha256 = (Get-FileHash -LiteralPath $outExe -Algorithm SHA256).Hash.ToLowerInvariant()
    signed = $signed; payload = $hashes
  } | ConvertTo-Json -Depth 4 | Set-Content -LiteralPath "$outExe.build.json" -Encoding UTF8
  Write-Host "Built: $outExe"
} finally {
  # Resolve and bound the generated target before recursive deletion.
  $resolvedBuild = [IO.Path]::GetFullPath($buildRoot)
  $allowedRoot = [IO.Path]::GetFullPath((Join-Path $Here 'installer-win\obj')) + [IO.Path]::DirectorySeparatorChar
  if (-not $resolvedBuild.StartsWith($allowedRoot, [StringComparison]::OrdinalIgnoreCase)) { throw 'Build cleanup target escaped installer-win/obj.' }
  if (Test-Path -LiteralPath $resolvedBuild) { Remove-Item -LiteralPath $resolvedBuild -Recurse -Force }
}
