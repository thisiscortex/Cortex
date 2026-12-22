# Hermetic security/selection checks; never install or download the application.
# Run: pwsh ./scripts/verify-windows-installer.ps1 [-LiveReleaseCheck]
[CmdletBinding()]
param([switch]$LiveReleaseCheck)
$ErrorActionPreference = 'Stop'
$root = Split-Path $PSScriptRoot -Parent
$distRepo = (Get-Content -Raw -LiteralPath (Join-Path $root 'products/w3i/profile.json') | ConvertFrom-Json).release.distributionRepository
$sourcePath = Join-Path $root 'install.ps1'
$source = Get-Content -Raw -LiteralPath $sourcePath
if ($source.Contains('thisiscortex/claude-sessions')) { throw 'Windows installer still targets the legacy source repository.' }
if (-not $source.Contains($distRepo) -or -not $source.Contains('$env:CORTEX_SOURCE_REPO')) { throw 'Windows installer source repository contract is missing.' }
$tokens = $null; $parseErrors = $null
$ast = [Management.Automation.Language.Parser]::ParseFile($sourcePath, [ref]$tokens, [ref]$parseErrors)
if ($parseErrors.Count) { throw ($parseErrors | Out-String) }
$requiredFunctions = @('Test-WindowsRelease', 'Get-WindowsRelease', 'Assert-InstallerArtifact', 'Write-StandaloneInstallReceipt', 'Dl', 'Test-PocketArchiveEntries', 'Remove-InstallerDuplicateSetupHook', 'Invoke-InstallerSetup', 'Restore-FailedApplicationInstall')
foreach ($name in $requiredFunctions) {
  $function = $ast.Find({ param($node) $node -is [Management.Automation.Language.FunctionDefinitionAst] -and $node.Name -eq $name }, $true)
  if (-not $function) { throw "Missing installer function: $name" }
  . ([scriptblock]::Create($function.Extent.Text))
}
function Assert-Check([bool]$Condition, [string]$Message) { if (-not $Condition) { throw $Message } }
function Assert-Rejected([scriptblock]$Action, [string]$Message) {
  $rejected = $false
  try { & $Action } catch { $rejected = $true }
  Assert-Check $rejected $Message
}
function New-ReleaseFixture([string]$Tag, [string[]]$Names) {
  [pscustomobject]@{
    url = "https://api.github.com/repos/$distRepo/releases/1"
    tag_name = $Tag; draft = $false; prerelease = $false
    assets = @($Names | ForEach-Object { [pscustomobject]@{ name = $_; state = 'uploaded'; size = 4; digest = 'sha256:' + ('a' * 64) } })
  }
}
$required = @('W3I-win-x64.zip', 'support.tar.gz', 'install.ps1')
Assert-Check (Test-PocketArchiveEntries @('._model.safetensors', 'model.safetensors', '._tokenizer.model', 'tokenizer.model')) 'Pinned archive metadata was rejected.'
Assert-Check (Test-PocketArchiveEntries @('tokenizer.model', 'model.safetensors')) 'Model entry order incorrectly matters.'
Assert-Check (-not (Test-PocketArchiveEntries @('model.safetensors', 'tokenizer.model', '../unexpected'))) 'Archive traversal was accepted.'
Assert-Check (-not (Test-PocketArchiveEntries @('model.safetensors', 'model.safetensors', 'tokenizer.model'))) 'Duplicate model entry was accepted.'
Assert-Check (-not (Test-PocketArchiveEntries @('model.safetensors'))) 'Missing tokenizer was accepted.'
$complete = New-ReleaseFixture 'w3i-v1.0.24' $required
Assert-Check (Test-WindowsRelease $complete $required) 'Complete Windows release was rejected.'
Assert-Check (-not (Test-WindowsRelease (New-ReleaseFixture 'w3i-v1.0.23' @('W3I-arm64.zip', 'support.tar.gz', 'install.ps1')) $required)) 'macOS-only release was accepted.'
Assert-Check (-not (Test-WindowsRelease (New-ReleaseFixture 'w3i-v1.0.23' @('W3I-win-x64.zip', 'support.tar.gz')) $required)) 'Missing installer script was accepted.'
foreach ($flag in @('draft', 'prerelease')) {
  $bad = New-ReleaseFixture 'w3i-v1.0.23' $required; $bad.$flag = $true
  Assert-Check (-not (Test-WindowsRelease $bad $required)) "$flag release was accepted."
}
$bad = New-ReleaseFixture 'w3i-v1.0.23' $required; $bad.assets[0].digest = $null
Assert-Check (-not (Test-WindowsRelease $bad $required)) 'Missing digest was accepted.'
$bad = New-ReleaseFixture 'w3i-v1.0.23' $required; $bad.assets[0].state = 'new'
Assert-Check (-not (Test-WindowsRelease $bad $required)) 'Incomplete upload was accepted.'
$bad = New-ReleaseFixture 'w3i-v1.0.23' (@($required) + @('W3I-win-x64.zip'))
Assert-Check (-not (Test-WindowsRelease $bad $required)) 'Duplicate app assets were accepted.'

# A full first page of non-Windows tags must not hide the older Windows release.
$script:requestCount = 0
function Invoke-RestMethod {
  param([string]$Uri, $Headers)
  $script:requestCount++
  if ($Uri -like '*/releases/tags/*') { return (New-ReleaseFixture 'w3i-v1.0.23' @('W3I-arm64.zip')) }
  # Match Invoke-RestMethod's non-enumerated JSON-array pipeline semantics.
  if ($Uri -like '*page=1') { Write-Output -NoEnumerate @(1..100 | ForEach-Object { New-ReleaseFixture "mac-$_" @('W3I-arm64.zip') }); return }
  Write-Output -NoEnumerate @($complete)
}
$selected = Get-WindowsRelease $distRepo $required
Assert-Check ($selected.tag_name -eq 'w3i-v1.0.24' -and $script:requestCount -eq 2) 'Release pagination did not select the complete Windows release.'
Assert-Rejected { Get-WindowsRelease $distRepo $required 'w3i-v1.0.23' } 'An explicitly pinned incomplete release was accepted.'
Remove-Item Function:Invoke-RestMethod

# The same embedded selector observes a new publication without rebuilding.
$script:channel = @(
  (New-ReleaseFixture 'w3i-v1.0.26' @('W3I-arm64.zip')),
  (New-ReleaseFixture 'w3i-v1.0.25' $required),
  $complete
)
function Invoke-RestMethod { param([string]$Uri, $Headers) Write-Output -NoEnumerate $script:channel }
Assert-Check ((Get-WindowsRelease $distRepo $required).tag_name -eq 'w3i-v1.0.25') 'Latest complete release was not selected.'
$script:channel += (New-ReleaseFixture 'w3i-v1.0.27' $required)
$script:channel += (New-ReleaseFixture 'cortex-v9.9.9' $required)
Assert-Check ((Get-WindowsRelease $distRepo $required).tag_name -eq 'w3i-v1.0.27') 'Installer stayed pinned after a newer complete release appeared.'
Remove-Item Function:Invoke-RestMethod

$scratch = Join-Path ([IO.Path]::GetTempPath()) ('cortex-installer-verifier-' + [Guid]::NewGuid().ToString('N'))
$previousLocal = $env:CORTEX_LOCAL_DIR
New-Item -ItemType Directory -Path $scratch | Out-Null
try {
  $versionPath = Join-Path $scratch 'version.json'
  $receiptPath = Join-Path $scratch 'app-install-result.json'
  @{ tag = 'v1.0.167' } | ConvertTo-Json | Set-Content -LiteralPath $versionPath
  Write-StandaloneInstallReceipt $versionPath $receiptPath
  $receipt = Get-Content -LiteralPath $receiptPath -Raw | ConvertFrom-Json
  Assert-Check ($receipt.schemaVersion -eq 1 -and $receipt.source -eq 'standalone-installer' -and $receipt.version -eq 'v1.0.167') 'Standalone completion evidence is invalid.'
  Assert-Check (([DateTime]$receipt.completedAt).ToUniversalTime() -le [DateTime]::UtcNow) 'Standalone completion time is invalid.'
  @{ tag = 'v1.0.168' } | ConvertTo-Json | Set-Content -LiteralPath $versionPath
  Write-StandaloneInstallReceipt $versionPath $receiptPath
  $savedReceipt = Get-Content -LiteralPath $receiptPath -Raw
  Assert-Check (($savedReceipt | ConvertFrom-Json).version -eq 'v1.0.168') 'A later standalone install did not replace its result.'
  @{ tag = 'invalid-release' } | ConvertTo-Json | Set-Content -LiteralPath $versionPath
  Assert-Rejected { Write-StandaloneInstallReceipt $versionPath $receiptPath } 'Malformed installed build was recorded as successful.'
  Assert-Check ((Get-Content -LiteralPath $receiptPath -Raw) -eq $savedReceipt) 'A failed result write replaced prior completion evidence.'
  Assert-Check (@(Get-ChildItem -LiteralPath $scratch -Filter '*.tmp').Count -eq 0) 'Standalone result left temporary files.'
  $builderAst = [Management.Automation.Language.Parser]::ParseFile((Join-Path $root 'build-installer.ps1'), [ref]$tokens, [ref]$parseErrors)
  $builderGuard = $builderAst.Find({ param($node) $node -is [Management.Automation.Language.FunctionDefinitionAst] -and $node.Name -eq 'Assert-UnpinnedInstallerSource' }, $true)
  . ([scriptblock]::Create($builderGuard.Extent.Text))
  Assert-UnpinnedInstallerSource $sourcePath
  $pinnedSource = Join-Path $scratch 'pinned.ps1'
  Set-Content -LiteralPath $pinnedSource -Value "`$env:CORTEX_VERSION = 'cortex-v1.0.160'"
  Assert-Rejected { Assert-UnpinnedInstallerSource $pinnedSource } 'Builder accepted an embedded version pin.'
  Set-Content -LiteralPath $pinnedSource -Value "`$env:CORTEX_LOCAL_DIR = 'C:\stale'"
  Assert-Rejected { Assert-UnpinnedInstallerSource $pinnedSource } 'Builder accepted an embedded offline pin.'
  $packagePath = Join-Path $scratch 'package.json'
  @{ scripts = @{ postinstall = 'historical setup hook'; start = 'node server.js' }; dependencies = @{ fixture = '1.0.0' } } | ConvertTo-Json | Set-Content -LiteralPath $packagePath -Encoding UTF8
  Remove-InstallerDuplicateSetupHook $packagePath
  $setupSuccess = Join-Path $scratch 'setup-success.ps1'
  Set-Content -LiteralPath $setupSuccess -Value "if ((Get-ExecutionPolicy -Scope Process) -ne 'Bypass') { exit 41 }; exit 0" -Encoding UTF8
  Invoke-InstallerSetup -Path $setupSuccess
  $setupFailure = Join-Path $scratch 'setup-failure.ps1'
  Set-Content -LiteralPath $setupFailure -Value 'exit 23' -Encoding UTF8
  Assert-Rejected { Invoke-InstallerSetup -Path $setupFailure } 'A failing setup child was accepted as an installed application.'

  # Exercise the same rollback function used by the real catch path. All paths
  # are disposable children of this verifier's guarded temp root.
  $transaction = Join-Path $scratch 'transaction'
  $installedApp = Join-Path $transaction 'Programs\Cortex'
  $previousApp = Join-Path $transaction 'previous-app'
  New-Item -ItemType Directory -Path $installedApp -Force | Out-Null
  Set-Content -LiteralPath (Join-Path $installedApp 'old-version.txt') -Value 'old'
  Move-Item -LiteralPath $installedApp -Destination $previousApp
  New-Item -ItemType Directory -Path $installedApp -Force | Out-Null
  Set-Content -LiteralPath (Join-Path $installedApp 'partial-new-version.txt') -Value 'w3i-v1.0.23'
  $rollback = Restore-FailedApplicationInstall $installedApp $previousApp $true @() 'Cortex.Verifier.Rollback'
  Assert-Check ($rollback -eq 'restored') 'Upgrade rollback did not report restoration.'
  Assert-Check ((Test-Path -LiteralPath (Join-Path $installedApp 'old-version.txt')) -and -not (Test-Path -LiteralPath (Join-Path $installedApp 'partial-new-version.txt'))) 'Upgrade rollback did not restore the previous app exactly.'

  Remove-Item -LiteralPath $transaction -Recurse -Force
  $freshShortcut = Join-Path $transaction 'Desktop\Cortex.lnk'
  New-Item -ItemType Directory -Path $installedApp -Force | Out-Null
  New-Item -ItemType Directory -Path (Split-Path $freshShortcut -Parent) -Force | Out-Null
  Set-Content -LiteralPath (Join-Path $installedApp 'partial-new-version.txt') -Value 'w3i-v1.0.23'
  Set-Content -LiteralPath $freshShortcut -Value 'shortcut'
  $freshRollback = Restore-FailedApplicationInstall $installedApp $previousApp $false @($freshShortcut) 'Cortex.Verifier.FreshRollback'
  Assert-Check ($freshRollback -eq 'removed') 'Fresh-install rollback did not report cleanup.'
  Assert-Check (-not (Test-Path -LiteralPath $installedApp) -and -not (Test-Path -LiteralPath $freshShortcut)) 'Fresh-install rollback left a partial app or shortcut.'

  $installerSource = Get-Content -LiteralPath $sourcePath -Raw
  $setupSource = Get-Content -LiteralPath (Join-Path $root 'setup.ps1') -Raw
  Assert-Check (($setupSource | Select-String -Pattern '\$env:PUPPETEER_SKIP_DOWNLOAD\s*=\s*''true''' -AllMatches).Matches.Count -eq 2) 'Graphical setup no longer skips Puppeteer browser downloads for both Bun and npm.'
  Assert-Check ($installerSource -match '\$installQualified = \$true') 'Installer no longer records its terminal qualification point.'
  Assert-Check ($installerSource -match 'restoring the previous application state') 'Installer no longer rolls back a failed app replacement.'
  Assert-Check ($installerSource -match 'removed the incomplete application payload') 'Installer no longer cleans a failed fresh app payload.'
  $package = Get-Content -LiteralPath $packagePath -Raw | ConvertFrom-Json
  Assert-Check (-not $package.scripts.PSObject.Properties['postinstall']) 'Historical setup hook was retained.'
  Assert-Check ($package.scripts.start -eq 'node server.js' -and $package.dependencies.fixture -eq '1.0.0') 'Support manifest content was changed beyond the duplicate setup hook.'
  Remove-InstallerDuplicateSetupHook $packagePath
  $artifact = Join-Path $scratch 'fixture.zip'
  [IO.File]::WriteAllBytes($artifact, [byte[]]@(1, 2, 3, 4))
  $hash = (Get-FileHash -LiteralPath $artifact -Algorithm SHA256).Hash
  Assert-InstallerArtifact $artifact $hash 4
  Assert-Rejected { Assert-InstallerArtifact $artifact ('b' * 64) 4 } 'Corrupt SHA-256 was accepted.'
  Assert-Rejected { Assert-InstallerArtifact $artifact $hash 5 } 'Truncated download was accepted.'
  Assert-Rejected { Assert-InstallerArtifact $artifact '' } 'Missing SHA-256 was accepted.'
  Assert-Rejected { Assert-InstallerArtifact (Join-Path $scratch 'missing.zip') $hash } 'Missing download was accepted.'
  # Local mode also requires declared checksums; it is not an integrity bypass.
  function Die($Message) { throw $Message }
  $env:CORTEX_LOCAL_DIR = $scratch
  $copy = Join-Path $scratch 'copy.zip'
  Assert-Rejected { Dl 'fixture.zip' $copy } 'Local mode accepted an undeclared artifact.'
  @{ 'fixture.zip' = $hash } | ConvertTo-Json | Set-Content -LiteralPath (Join-Path $scratch 'installer-artifacts.json') -Encoding UTF8
  Dl 'fixture.zip' $copy
  Assert-Check ((Get-FileHash -LiteralPath $copy -Algorithm SHA256).Hash -eq $hash) 'Local verified copy differs from the declared artifact.'
  [IO.File]::WriteAllBytes($artifact, [byte[]]@(9, 9, 9, 9))
  Assert-Rejected { Dl 'fixture.zip' $copy } 'Tampered local artifact was accepted.'
} finally {
  $env:CORTEX_LOCAL_DIR = $previousLocal
  $resolved = [IO.Path]::GetFullPath($scratch)
  $allowed = [IO.Path]::GetFullPath([IO.Path]::GetTempPath()).TrimEnd([IO.Path]::DirectorySeparatorChar) + [IO.Path]::DirectorySeparatorChar
  if (-not $resolved.StartsWith($allowed, [StringComparison]::OrdinalIgnoreCase) -or (Split-Path $resolved -Leaf) -notlike 'cortex-installer-verifier-*') { throw 'Unsafe verifier cleanup path.' }
  Remove-Item -LiteralPath $resolved -Recurse -Force
}
foreach ($file in @('install.ps1', 'setup.ps1', 'build-installer.ps1', 'scripts\verify-windows-installer.ps1', 'scripts\verify-windows-installer-mcp.ps1', 'scripts\verify-windows-installer-shortcut.ps1')) {
  $errors = $null; $parsedTokens = $null
  [void][Management.Automation.Language.Parser]::ParseFile((Join-Path $root $file), [ref]$parsedTokens, [ref]$errors)
  Assert-Check ($errors.Count -eq 0) "PowerShell syntax errors in $file."
}
& (Join-Path $PSScriptRoot 'verify-windows-installer-mcp.ps1')
& (Join-Path $PSScriptRoot 'verify-windows-installer-shortcut.ps1')
if ($LiveReleaseCheck) {
  if ($distRepo -notmatch '^[A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+$') { throw 'Invalid W3I repository' }
  $live = Get-WindowsRelease -Repository $distRepo -RequiredAssets $required
  Write-Host "Live Windows release: $($live.tag_name)"
}
Write-Host 'Windows installer verification passed: success/failure setup, upgrade rollback, fresh partial cleanup, complete releases, pagination, pinned tags, SHA-256, sizes, local integrity, syntax.'
