# Runs the actual release entrypoint with bounded build/GitHub substitutes.
# No source branch operations, real builds, credentials, or network writes.
[CmdletBinding()]
param()
$ErrorActionPreference = 'Stop'
if ($env:OS -ne 'Windows_NT') { Write-Host 'Windows local release verifier: skipped'; return }
$repoRoot = Split-Path -Parent $PSScriptRoot
. (Join-Path $repoRoot 'release/windows-local-common.ps1')
$distRepo = (Get-Content -Raw -LiteralPath (Join-Path $repoRoot 'products/w3i/profile.json') | ConvertFrom-Json).release.distributionRepository
$qualifiedNode = (Resolve-ReleaseNode).Path
$temporary = Join-Path ([IO.Path]::GetTempPath()) "cortex-release-test-$([Guid]::NewGuid())"
$names = @('CORTEX_RELEASE_NODE_BIN', 'CORTEX_SOURCE_DIR', 'CORTEX_BUILDER_RELEASE',
  'PUBLISH_REPO', 'SOURCE_REPO', 'PUBLISH_TARGET', 'BUILD_EXE', 'CORTEX_INSTALL_SCRIPT',
  'CORTEX_EXE_BUILDER_SCRIPT', 'PATH', 'PSModulePath', 'CI', 'HOME', 'USERPROFILE',
  'NODE_OPTIONS', 'GITHUB_TOKEN', 'GH_TOKEN', 'GIT_TERMINAL_PROMPT',
  'CSC_IDENTITY_AUTO_DISCOVERY', 'NoDefaultCurrentDirectoryInExePath',
  'APP_PRODUCT_ID', 'NEXT_PUBLIC_APP_PRODUCT_ID', 'APP_BROWSER_PARTITION',
  'APP_BROWSER_NAME', 'ELECTRON_RUN_AS_NODE', 'CORTEX_UNPACKED_APP',
  'CORTEX_TRANSCRIPT_PARSER_ORACLE')
$saved = @{}
foreach ($name in $names) { $saved[$name] = [Environment]::GetEnvironmentVariable($name, 'Process') }
$originalLocation = Get-Location
function Assert-That($condition, [string]$message) { if (-not $condition) { throw $message } }
function Assert-BuildEnvironment {
  param([switch]$ElectronGate)
  Assert-That (-not $env:GITHUB_TOKEN -and -not $env:GH_TOKEN) 'publication credential reached a build command'
  Assert-That ($env:CI -eq '1') 'CI was not set'
  Assert-That ($env:HOME -eq $env:USERPROFILE -and $env:USERPROFILE -like '*cortex-windows-release-*\build-home') 'build profile was not isolated'
  if ($ElectronGate) { Assert-That ($null -eq [Environment]::GetEnvironmentVariable('NODE_OPTIONS', 'Process')) 'unsupported NODE_OPTIONS reached packaged Electron' }
  else { Assert-That ($env:NODE_OPTIONS -match '--max-old-space-size=8192') 'Node heap floor missing' }
  Assert-That (-not $env:NoDefaultCurrentDirectoryInExePath -and $null -eq [Environment]::GetEnvironmentVariable('ELECTRON_RUN_AS_NODE', 'Process')) 'inherited build hazards remain'
  Assert-That ($env:APP_PRODUCT_ID -eq 'w3i') 'direct W3I release did not select the W3I profile'
}
function git {
  $global:LASTEXITCODE = 0
  switch ($args[0]) {
    'status' { return $global:CortexReleaseTest.Dirty }
    'describe' { return 'w3i-v1.2.3' }
    'rev-parse' {
      if ($args[1] -eq 'HEAD' -and $global:CortexReleaseTest.WrongHead) { return ('b' * 40) }
      return ('a' * 40)
    }
    'remote' { return 'https://github.com/example/source.git' }
    default { throw "Unexpected git operation: $args" }
  }
}
function bun {
  $global:LASTEXITCODE = 0
  if ($args[0] -eq '--version') {
    Assert-That (-not $env:GITHUB_TOKEN -and -not $env:GH_TOKEN) 'publication credential reached a runtime probe'
    return '1.3.14'
  }
  Assert-BuildEnvironment
  $global:CortexReleaseTest.BuildCalls++
  if ($global:CortexReleaseTest.InstallFailure -and $args[0] -eq 'install') { $global:LASTEXITCODE = 1; return }
  if ($args[1] -eq 'dist:dir') {
    Assert-That (($args -join ' ') -eq 'run dist:dir --win --x64 --publish never') 'electron-builder can publish implicitly'
    Copy-Item -LiteralPath (Join-Path $PWD 'version.json') -Destination (Join-Path $PWD 'dist-electron/win-unpacked/resources/standalone/version.json') -Force
  }
}
function node {
  if ([string]$args[0] -like '*release-candidate.mjs') {
    # Stand-in for scripts/release-candidate.mjs (its GitHub logic has its own
    # suite): checks the token arrives on stdin only and records the protocol.
    $token = (@($input) -join '').Trim()
    Assert-That ($token -ceq 'fixture-secret-never-forwarded') 'release candidate did not receive the token on stdin'
    Assert-That (-not $env:GITHUB_TOKEN -and -not $env:GH_TOKEN) 'publication credential reached the release candidate environment'
    $state = $global:CortexReleaseTest
    $state.HttpCalls++
    $state.Candidate.Add([string]$args[1])
    $global:LASTEXITCODE = 0
    switch ([string]$args[1]) {
      'open' {
        if ($state.Foreign) { $global:LASTEXITCODE = 1; return '{"error":"release w3i-v1.2.3 does not belong to this source commit"}' }
        if ($state.StaleDraft) { $global:LASTEXITCODE = 1; return '{"error":"A draft release for w3i-v1.2.3 was made from another commit"}' }
        return '{"id":1,"draft":true,"created":true,"url":"https://example.invalid/draft"}'
      }
      'asset' {
        if ($state.ExistingSupport -or ($state.Assets | Where-Object { $_.name -eq 'support.tar.gz' })) { return '{"name":"support.tar.gz","browser_download_url":"https://example.invalid/support"}' }
        return 'null'
      }
      'finalize' {
        $state.FinalizeArgs = $args -join ' '
        return '{"published":false,"waiting":["macos"],"url":"https://example.invalid/draft"}'
      }
    }
    throw "Unexpected release candidate command: $args"
  }
  Assert-BuildEnvironment -ElectronGate:($args[0] -in @('scripts/verify-windows-unpacked.mjs', 'scripts/verify-session-transcript-worker-unpacked.mjs', 'scripts/verify-trading-safety-packaged.mjs', 'scripts/verify-git-review-packaged.mjs'))
  $global:LASTEXITCODE = 0
  $global:CortexReleaseTest.Gates.Add([string]$args[0])
  if ($args[0] -eq 'scripts/verify-session-transcript-worker-unpacked.mjs') {
    Assert-That ($env:CORTEX_TRANSCRIPT_PARSER_ORACLE -eq '1') 'parser worker oracle flag missing'
    Assert-That ($env:CORTEX_UNPACKED_APP -like '*win-unpacked') 'worker selected a stale architecture directory'
  }
  if ($global:CortexReleaseTest.FailGate -eq $args[0]) { $global:LASTEXITCODE = 1; return }
  if ($args[0] -eq 'scripts/build-support-bundle.mjs') { [IO.File]::WriteAllText($args[1], 'support fixture') }
}
function Invoke-RestMethod {
  param($Uri, $Headers, $Method, $Body, $ContentType, $InFile)
  $state = $global:CortexReleaseTest
  $state.HttpCalls++
  if ($Method -eq 'Delete') { $state.Deletes++; return }
  if ($Method -eq 'Post' -and $Uri -like 'https://uploads.github.com/*') {
    $name = [Uri]::UnescapeDataString(($Uri -split '\?name=')[1])
    $asset = @{ id = $state.Assets.Count + 1; name = $name; state = 'uploaded'; size = (Get-Item -LiteralPath $InFile).Length; digest = 'sha256:' + (Get-FileHash -LiteralPath $InFile).Hash.ToLowerInvariant(); browser_download_url = 'https://example.invalid/fixture' }
    if ($state.BadDigest) { $asset.digest = 'sha256:' + ('0' * 64) }
    $state.Assets.Add($asset)
    $state.Uploads.Add($name)
    return $asset
  }
  if ($Uri -like '*/releases/assets/*') {
    $asset = $state.Assets | Where-Object { $_.id -eq [int]($Uri.Split('/')[-1]) } | Select-Object -First 1
    if ($state.BadReadback) { return @{ name = $asset.name; state = 'uploaded'; size = 0; digest = $asset.digest } }
    return $asset
  }
  if ($Uri -like '*/releases/*/assets?*') { return $state.Assets.ToArray() }
  if ($Method -eq 'Get' -and $Uri -eq "https://api.github.com/repos/$distRepo") { return @{ private = $true; default_branch = 'main'; full_name = $distRepo; permissions = @{ push = $true } } }
  throw "Unexpected HTTP request: $Method $Uri"
}
function New-Fixture {
  param([string]$Name)
  $fixture = Join-Path $temporary $Name
  New-Item -ItemType Directory -Path (Join-Path $fixture '.git'), (Join-Path $fixture 'release'), (Join-Path $fixture 'dist-electron/win-unpacked/resources/standalone'), (Join-Path $fixture 'dist-electron/win-arm64-unpacked') -Force | Out-Null
  Copy-Item -LiteralPath (Join-Path $repoRoot 'release-windows-local.ps1') -Destination $fixture
  Copy-Item -LiteralPath (Join-Path $repoRoot 'release/windows-local-common.ps1') -Destination (Join-Path $fixture 'release')
  New-Item -ItemType Directory -Path (Join-Path $fixture 'scripts') -Force | Out-Null
  Copy-Item -LiteralPath (Join-Path $repoRoot 'scripts/release-candidate.mjs') -Destination (Join-Path $fixture 'scripts')
  [IO.File]::WriteAllText((Join-Path $fixture 'package.json'), '{"packageManager":"bun@1.3.14","build":{"appId":"com.local.cortex","productName":"Cortex"}}')
  [IO.File]::WriteAllText((Join-Path $fixture 'install.ps1'), "else { '$distRepo' }")
  New-Item -ItemType Directory -Path (Join-Path $fixture 'products/w3i') -Force | Out-Null
  Copy-Item (Join-Path $repoRoot 'products/w3i/profile.json') (Join-Path $fixture 'products/w3i')
  $stamp = '{"tag":"v1.2.2","commit":"bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb","builtAt":"2026-10-01T00:00:00Z","publishRepo":"{repo}"}'.Replace('{repo}', $distRepo)
  [IO.File]::WriteAllText((Join-Path $fixture 'version.json'), $stamp, [Text.UTF8Encoding]::new($true))
  $global:CortexReleaseTest = @{ Dirty = @(' M version.json'); BuildCalls = 0; HttpCalls = 0; Deletes = 0; Gates = [Collections.Generic.List[string]]::new(); Candidate = [Collections.Generic.List[string]]::new(); Uploads = [Collections.Generic.List[string]]::new(); Assets = [Collections.Generic.List[object]]::new() }
  return $fixture
}
function Run-Release {
  param([string]$Fixture, [string]$ExpectedError, [switch]$BuildOnly, [switch]$PublishOnly)
  $before = @{}
  foreach ($name in $names) { $before[$name] = [Environment]::GetEnvironmentVariable($name, 'Process') }
  $bytes = [Convert]::ToBase64String([IO.File]::ReadAllBytes((Join-Path $Fixture 'version.json')))
  $location = (Get-Location).Path
  $caught = $null
  try { & (Join-Path $Fixture 'release-windows-local.ps1') w3i-v1.2.3 -TargetArch x64 -BuildOnly:$BuildOnly -PublishOnly:$PublishOnly }
  catch { $caught = $_.Exception.Message }
  Assert-That ([Convert]::ToBase64String([IO.File]::ReadAllBytes((Join-Path $Fixture 'version.json'))) -ceq $bytes) 'original version stamp bytes were not restored'
  Assert-That ((Get-Location).Path -eq $location) 'caller directory was not restored'
  foreach ($name in $names) { Assert-That ([Environment]::GetEnvironmentVariable($name, 'Process') -ceq $before[$name]) "caller environment changed: $name (release error: $caught)" }
  if ($ExpectedError) { Assert-That ($caught -like "*$ExpectedError*") "Expected '$ExpectedError', got '$caught'" }
  else { Assert-That (-not $caught) "Unexpected release failure: $caught" }
  if ($ExpectedError) { Assert-That ($global:CortexReleaseTest.Uploads.Count -eq 0 -or $ExpectedError -like '*SHA256*') 'failed gate allowed publication' }
}
try {
  foreach ($name in $names) {
    if ($name -like 'CORTEX_*' -or $name -in @('PUBLISH_REPO', 'SOURCE_REPO', 'PUBLISH_TARGET', 'BUILD_EXE')) { [Environment]::SetEnvironmentVariable($name, $null, 'Process') }
  }
  $env:CORTEX_RELEASE_NODE_BIN = $qualifiedNode
  # The fixtures cover the publication protocol, not the .NET installer build.
  $env:BUILD_EXE = '0'
  $env:GITHUB_TOKEN = 'fixture-secret-never-forwarded'
  $env:GH_TOKEN = 'second-fixture-secret'
  $env:CI = 'original-ci'
  $env:NODE_OPTIONS = '--trace-warnings --max-old-space-size=1024'
  $env:APP_PRODUCT_ID = 'w3i'
  $env:ELECTRON_RUN_AS_NODE = '1'
  $env:NoDefaultCurrentDirectoryInExePath = '1'
  Assert-That ((Get-ReleaseHeapOptions '--trace-warnings --max_old_space_size 12288') -eq '--trace-warnings --max-old-space-size=12288') 'larger heap or unrelated options lost'
  $fixture = New-Fixture 'success'
  Run-Release $fixture
  Assert-That (($global:CortexReleaseTest.Uploads -join ',') -eq 'W3I-win-x64.zip,support.tar.gz,install.ps1,installer-artifacts.json') 'checksum declaration was not uploaded last'
  Assert-That (($global:CortexReleaseTest.Candidate -join ',') -eq 'open,open,asset,finalize') 'release candidate was not opened before the build, rejoined, then finalized last'
  Assert-That ($global:CortexReleaseTest.FinalizeArgs -like '*--require macos,windows*--installers false*--prerelease false*') 'release candidate does not wait for macOS on the production channel'
  $builds = $global:CortexReleaseTest.BuildCalls
  Run-Release $fixture -PublishOnly
  Assert-That ($global:CortexReleaseTest.BuildCalls -eq $builds -and $global:CortexReleaseTest.Uploads.Count -eq 4 -and $global:CortexReleaseTest.Deletes -eq 0) 'publish resume rebuilt or replaced identical assets'
  $fixture = New-Fixture 'build-only'
  Run-Release $fixture -BuildOnly
  Assert-That ($global:CortexReleaseTest.HttpCalls -eq 0) 'BuildOnly used GitHub'
  foreach ($case in @(
    @{ Name = 'install-fails'; Setting = 'InstallFailure'; Value = $true; Error = 'bun install failed' },
    @{ Name = 'smoke-fails'; Setting = 'FailGate'; Value = 'scripts/verify-windows-unpacked.mjs'; Error = 'unpacked smoke failed' },
    @{ Name = 'worker-fails'; Setting = 'FailGate'; Value = 'scripts/verify-session-transcript-worker-unpacked.mjs'; Error = 'worker smoke failed' },
    @{ Name = 'archive-fails'; Setting = 'FailGate'; Value = 'scripts/verify-windows-release-artifacts.mjs'; Error = 'artifact verification failed' },
    @{ Name = 'foreign-release'; Setting = 'Foreign'; Value = $true; Error = 'does not belong' },
    @{ Name = 'stale-draft'; Setting = 'StaleDraft'; Value = $true; Error = 'made from another commit' },
    @{ Name = 'source-dirty'; Setting = 'Dirty'; Value = @(' M package.json'); Error = 'not clean' },
    @{ Name = 'staged-version'; Setting = 'Dirty'; Value = @('M  version.json'); Error = 'not clean' },
    @{ Name = 'head-mismatch'; Setting = 'WrongHead'; Value = $true; Error = 'HEAD must point' },
    @{ Name = 'bad-upload-digest'; Setting = 'BadDigest'; Value = $true; Error = 'SHA256 verification failed' },
    @{ Name = 'bad-readback'; Setting = 'BadReadback'; Value = $true; Error = 'SHA256 verification failed' }
  )) {
    $fixture = New-Fixture $case.Name
    $global:CortexReleaseTest[$case.Setting] = $case.Value
    Run-Release $fixture -ExpectedError $case.Error
  }
  $fixture = New-Fixture 'support-kept'
  $global:CortexReleaseTest.ExistingSupport = $true
  Run-Release $fixture
  Assert-That (($global:CortexReleaseTest.Uploads -join ',') -eq 'W3I-win-x64.zip,install.ps1,installer-artifacts.json') 'a support bundle already on the release was replaced'
  $fixture = New-Fixture 'invalid-stamp'
  [IO.File]::WriteAllText((Join-Path $fixture 'version.json'), '{"tag":"hand edited"}')
  Run-Release $fixture -ExpectedError 'not a generated release stamp'
  $fixture = New-Fixture 'locked'
  New-Item -ItemType Directory -Path (Join-Path $fixture '.cortex-run') -Force | Out-Null
  $held = [IO.File]::Open((Join-Path $fixture '.cortex-run/windows-release.lock'), 'OpenOrCreate', 'ReadWrite', 'None')
  try { Run-Release $fixture -ExpectedError 'another Windows release' } finally { $held.Dispose() }
  Write-Host "Windows local release regression: 18 scenarios passed (PowerShell $($PSVersionTable.PSVersion))."
} finally {
  foreach ($name in $saved.Keys) {
    if ($null -eq $saved[$name]) { Remove-Item -LiteralPath "Env:$name" -ErrorAction SilentlyContinue }
    else { [Environment]::SetEnvironmentVariable($name, $saved[$name], 'Process') }
  }
  Set-Location -LiteralPath $originalLocation.Path
  Remove-Variable CortexReleaseTest -Scope Global -ErrorAction SilentlyContinue
  $resolved = [IO.Path]::GetFullPath($temporary)
  $tempRoot = [IO.Path]::GetFullPath([IO.Path]::GetTempPath()).TrimEnd('\') + '\'
  if ($resolved.StartsWith($tempRoot, [StringComparison]::OrdinalIgnoreCase) -and (Split-Path -Leaf $resolved) -like 'cortex-release-test-*') { Remove-Item -LiteralPath $resolved -Recurse -Force -ErrorAction SilentlyContinue }
}
