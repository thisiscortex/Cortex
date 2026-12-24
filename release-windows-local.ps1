# Build and publish the unsigned Windows release from the already checked-out tag.
# Usage: ./release-windows-local.ps1 w3i-v1.2.3 -TargetArch x64
# install.ps1 downloads W3I-win-x64.zip only, so an arm64 host must pass
# -TargetArch x64 for the published asset to be the one the installer asks for.
# Add -BuildOnly to package without publishing, or -PublishOnly to verify/publish an
# existing build after an upload failure. PowerShell 5.1 and 7 are supported.
# The release is a draft release candidate shared with release-macos-local.sh:
# whichever platform starts first opens it, both upload into it, and the last
# platform to finish publishes it (scripts/release-candidate.mjs).
# Optional env: CORTEX_RELEASE_NODE_BIN (Node 22 path), PUBLISH_REPO, SOURCE_REPO,
# PUBLISH_TARGET, GITHUB_TOKEN/GH_TOKEN, BUILD_EXE (default 1; needs the .NET 8 SDK), CORTEX_SOURCE_DIR,
# CORTEX_INSTALL_SCRIPT, CORTEX_EXE_BUILDER_SCRIPT,
# CORTEX_RELEASE_REQUIRE (platforms to wait for; default macos,windows),
# CORTEX_RELEASE_SKIP_SENTRY=1 (explicit owner-requested source-map skip),
# CORTEX_RELEASE_PRERELEASE (0/1; Cortex Builder sets its target's channel).
# EXE signing: SIGN_PFX / SIGN_PFX_PASS or SIGN_THUMBPRINT, per build-installer.ps1.
[CmdletBinding()]
param(
  [string]$Tag,
  [ValidateSet('x64', 'arm64')][string]$TargetArch,
  [switch]$BuildOnly,
  [switch]$PublishOnly
)

$ErrorActionPreference = 'Stop'
if ($BuildOnly -and $PublishOnly) { throw '-BuildOnly and -PublishOnly are mutually exclusive' }
if ($env:OS -ne 'Windows_NT') { throw 'this release script requires Windows' }
$SentryUploadToken = $env:SENTRY_AUTH_TOKEN
Remove-Item Env:SENTRY_AUTH_TOKEN -ErrorAction SilentlyContinue
. (Join-Path $PSScriptRoot 'release/windows-local-common.ps1')

$OriginalLocation = Get-Location
$EnvironmentBackup = @{}
foreach ($name in @('PATH', 'PSModulePath', 'CARGO_HOME', 'RUSTUP_HOME', 'CI', 'HOME', 'USERPROFILE', 'NODE_OPTIONS',
  'GITHUB_TOKEN', 'GH_TOKEN', 'GIT_TERMINAL_PROMPT', 'CSC_IDENTITY_AUTO_DISCOVERY',
  'NoDefaultCurrentDirectoryInExePath', 'APP_PRODUCT_ID', 'NEXT_PUBLIC_APP_PRODUCT_ID',
  'APP_BROWSER_PARTITION', 'APP_BROWSER_NAME', 'ELECTRON_RUN_AS_NODE',
  'CORTEX_UNPACKED_APP', 'CORTEX_TRANSCRIPT_PARSER_ORACLE')) {
  $EnvironmentBackup[$name] = [Environment]::GetEnvironmentVariable($name, 'Process')
}
$VersionBytes = $null
$VersionWritten = $false
$ReleaseLock = $null
$Scratch = $null
try {
  # A Windows PowerShell child can inherit the PS7 module search path. Load the
  # host's built-ins before a long build discovers a missing Get-FileHash.
  $env:PSModulePath = (Join-Path $PSHOME 'Modules') + ';' + $env:PSModulePath
  Import-Module Microsoft.PowerShell.Utility -Force
  $Root = if ($env:CORTEX_SOURCE_DIR) { $env:CORTEX_SOURCE_DIR } else { $PSScriptRoot }
  if (-not [IO.Path]::IsPathRooted($Root) -or -not (Test-Path -LiteralPath (Join-Path $Root '.git'))) { throw 'CORTEX_SOURCE_DIR must be an absolute Git workspace' }
  $Root = (Resolve-Path -LiteralPath $Root).Path
  if ($env:CORTEX_BUILDER_RELEASE -ne '1' -and $Root -ne $PSScriptRoot) { throw 'direct releases must build the checkout containing release-windows-local.ps1; CORTEX_SOURCE_DIR is reserved for Cortex Builder' }
  Set-Location -LiteralPath $Root
  if (-not $Tag) {
    $Tag = git describe --tags --exact-match HEAD 2>$null
    if ($LASTEXITCODE -ne 0) { throw 'HEAD must have an exact W3I release tag' }
  }
  if ($Tag -notmatch '^w3i-v\d+\.\d+\.\d+$') { throw 'usage: release-windows-local.ps1 w3i-vX.Y.Z' }
  Assert-ReleaseSourceClean
  $Commit = git rev-parse "$Tag^{commit}"
  if ($LASTEXITCODE -ne 0 -or $Commit -cnotmatch '^[a-f0-9]{40}$') { throw "cannot resolve tag $Tag" }
  $Head = git rev-parse HEAD
  if ($LASTEXITCODE -ne 0 -or $Head -ne $Commit) { throw "HEAD must point at $Tag" }
  Write-Host "CORTEX_RELEASE_SOURCE=$Root@$Commit"
  $Version = $Tag -replace '^w3i-', ''
  $VersionFile = Join-Path $Root 'version.json'
  $VersionBytes = [IO.File]::ReadAllBytes($VersionFile)

  $ExpectedAppId = 'com.local.cortex'
  $ExpectedProductName = 'Cortex'
  $ReleasePrerelease = $env:CORTEX_BUILDER_RELEASE -eq '1'
  if ($ReleasePrerelease) { $ExpectedAppId = 'com.local.cortex.development'; $ExpectedProductName = 'Cortex Development' }
  # Direct releases start from the shared Cortex source baseline and package the
  # W3I profile; Builder releases keep their Cortex Development identity.
  $PackagedAppId = if ($ReleasePrerelease) { $ExpectedAppId } else { 'com.appfactory123.w3i' }
  $PackagedProductName = if ($ReleasePrerelease) { $ExpectedProductName } else { 'W3I' }
  # A Builder build is the Development identity either way; whether its GitHub
  # release is a prerelease is the target's choice (Cortex publishes stable
  # releases so installers and the updater find them as "Latest").
  if ($env:CORTEX_RELEASE_PRERELEASE -and $env:CORTEX_RELEASE_PRERELEASE -notin @('0', '1')) { throw 'CORTEX_RELEASE_PRERELEASE must be 0 or 1' }
  $PublishPrerelease = if ($env:CORTEX_RELEASE_PRERELEASE) { $env:CORTEX_RELEASE_PRERELEASE -eq '1' } else { $ReleasePrerelease }
  $pkg = Get-Content -LiteralPath (Join-Path $Root 'package.json') -Raw | ConvertFrom-Json
  if ($pkg.build.appId -ne $ExpectedAppId -or $pkg.build.productName -ne $ExpectedProductName) { throw "release requires appId=$ExpectedAppId and productName=$ExpectedProductName" }
  foreach ($name in @('APP_PRODUCT_ID', 'NEXT_PUBLIC_APP_PRODUCT_ID', 'APP_BROWSER_PARTITION', 'APP_BROWSER_NAME', 'ELECTRON_RUN_AS_NODE')) { Remove-Item -LiteralPath "Env:$name" -ErrorAction SilentlyContinue }
  if (-not $ReleasePrerelease) { $env:APP_PRODUCT_ID = 'w3i' }
  # A product with a baked Sentry configuration ships telemetry, so its direct
  # release must upload the exact build's source maps. An explicit
  # SENTRY_AUTH_TOKEN wins; otherwise read this product's
  # SENTRY_AUTH_TOKEN_<PRODUCT> from the gitignored .env.local (read, never run).
  if ($env:CORTEX_RELEASE_SKIP_SENTRY -and $env:CORTEX_RELEASE_SKIP_SENTRY -notin @('0', '1')) { throw 'CORTEX_RELEASE_SKIP_SENTRY must be 0 or 1' }
  $SkipSentry = $env:CORTEX_RELEASE_SKIP_SENTRY -eq '1'
  $SentrySourceMaps = -not $SkipSentry -and -not $ReleasePrerelease -and (Test-Path -LiteralPath (Join-Path $Root "products/$env:APP_PRODUCT_ID/observability.json"))
  if ($SkipSentry) { Write-Host 'Skipping exact-build Sentry source-map upload by explicit owner request.' }
  $SentryTokenKey = if ($SentrySourceMaps) { 'SENTRY_AUTH_TOKEN_' + $env:APP_PRODUCT_ID.ToUpperInvariant().Replace('-', '_') }
  $EnvLocal = Join-Path $Root '.env.local'
  if ($SentrySourceMaps -and -not $SentryUploadToken -and (Test-Path -LiteralPath $EnvLocal)) {
    foreach ($line in Get-Content -LiteralPath $EnvLocal) {
      if ($line -match "^\s*(?:export\s+)?$SentryTokenKey=[`"']?([^`"'\s]*)[`"']?\s*$") { $SentryUploadToken = $Matches[1] }
    }
  }
  if ($SentrySourceMaps -and -not $PublishOnly -and -not $BuildOnly -and -not $SentryUploadToken) {
    throw "a Sentry token is required for the exact-build source-map upload: add $SentryTokenKey=<token> to .env.local, or set SENTRY_AUTH_TOKEN"
  }

  $SourceRepo = if ($env:SOURCE_REPO) { $env:SOURCE_REPO } else { Get-GitHubRepo }
  if ($SourceRepo -notmatch '^[A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+$') { throw 'set SOURCE_REPO=owner/repo or configure a GitHub origin remote' }
  if ($ReleasePrerelease) {
    $PublishRepo = $env:PUBLISH_REPO
  } else {
    $PublishRepo = (Get-Content -Raw -LiteralPath (Join-Path $Root 'products/w3i/profile.json') | ConvertFrom-Json).release.distributionRepository
    if (-not (Get-Content -Raw -LiteralPath (Join-Path $Root 'install.ps1')).Contains("`$W3iDist = '$PublishRepo'")) {
      throw 'Stale Windows installer. Run node scripts/release-repository.mjs --sync'
    }
    if ($env:PUBLISH_REPO -and $env:PUBLISH_REPO -cne $PublishRepo) { throw 'Conflicting W3I PUBLISH_REPO' }
    if ($PublishRepo -eq $SourceRepo) { throw 'W3I requires a separate public distribution repository' }
  }
  if ($PublishRepo -notmatch '^[A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+$' -or @($PublishRepo.Split('/') | Where-Object { $_ -in @('.', '..') }).Count) { throw 'set PUBLISH_REPO=owner/repo' }
  $PublishTarget = if ($env:PUBLISH_TARGET) { $env:PUBLISH_TARGET } elseif ($PublishRepo -eq $SourceRepo) { $Commit } else { 'main' }
  if (-not $PublishTarget -or $PublishTarget -match '\s') { throw 'set PUBLISH_TARGET to a branch or commit in PUBLISH_REPO' }
  $ReleaseRequire = if ($env:CORTEX_RELEASE_REQUIRE) { $env:CORTEX_RELEASE_REQUIRE } elseif ($ReleasePrerelease) { 'windows' } else { 'macos,windows' }
  if ($ReleaseRequire -notin @('windows', 'macos,windows', 'windows,macos')) { throw 'CORTEX_RELEASE_REQUIRE must be windows or macos,windows' }
  # Cortex's own helper beside this script, never a copy from a user-chosen
  # CORTEX_SOURCE_DIR workspace.
  $RcScript = Join-Path $PSScriptRoot 'scripts/release-candidate.mjs'
  if (-not $BuildOnly -and -not (Test-Path -LiteralPath $RcScript -PathType Leaf)) { throw "release candidate helper missing: $RcScript" }
  $InstallAsset = if ($env:CORTEX_INSTALL_SCRIPT) { $env:CORTEX_INSTALL_SCRIPT } else { Join-Path $Root 'install.ps1' }
  if (-not [IO.Path]::IsPathRooted($InstallAsset) -or -not (Test-Path -LiteralPath $InstallAsset -PathType Leaf)) { throw 'CORTEX_INSTALL_SCRIPT must be an absolute readable file' }
  $BuildExe = if ($env:BUILD_EXE) { $env:BUILD_EXE } elseif ($ReleasePrerelease -or $BuildOnly) { '0' } else { '1' }
  if ($BuildExe -notin @('0', '1')) { throw 'BUILD_EXE must be 0 or 1' }
  $ExeBuilder = if ($env:CORTEX_EXE_BUILDER_SCRIPT) { $env:CORTEX_EXE_BUILDER_SCRIPT } else { Join-Path $Root 'build-installer.ps1' }
  if ($BuildExe -eq '1' -and (-not [IO.Path]::IsPathRooted($ExeBuilder) -or -not (Test-Path -LiteralPath $ExeBuilder -PathType Leaf))) { throw 'CORTEX_EXE_BUILDER_SCRIPT must be an absolute readable file' }

  # Even runtime probes must not inherit publication credentials.
  $env:GITHUB_TOKEN = $null
  $env:GH_TOKEN = $null
  $runtime = Resolve-ReleaseNode
  $env:PATH = (Split-Path -Parent $runtime.Path) + ';' + $env:PATH
  $env:NODE_OPTIONS = Get-ReleaseHeapOptions $env:NODE_OPTIONS
  if (-not $TargetArch) { $TargetArch = $runtime.Arch }
  if ($TargetArch -notin @('x64', 'arm64')) { throw 'set -TargetArch x64 or arm64 on this host' }
  if (-not $PublishOnly) {
    $bunVersion = & bun --version
    if ($LASTEXITCODE -ne 0 -or "bun@$bunVersion" -cne $pkg.packageManager) { throw "install the pinned $($pkg.packageManager) release runtime" }
  }

  $lockDir = Join-Path $Root '.cortex-run'
  New-Item -ItemType Directory -Path $lockDir -Force | Out-Null
  try { $ReleaseLock = [IO.File]::Open((Join-Path $lockDir 'windows-release.lock'), [IO.FileMode]::OpenOrCreate, [IO.FileAccess]::ReadWrite, [IO.FileShare]::None) }
  catch { throw 'another Windows release owns .cortex-run/windows-release.lock' }

  $Token = $null
  if (-not $BuildOnly) {
    $Token = if ($EnvironmentBackup['GITHUB_TOKEN']) { $EnvironmentBackup['GITHUB_TOKEN'] } else { $EnvironmentBackup['GH_TOKEN'] }
    if (-not $Token) {
      $env:GIT_TERMINAL_PROMPT = '0'
      $credentials = "protocol=https`nhost=github.com`n`n" | git credential fill 2>$null
      if ($LASTEXITCODE -eq 0) {
        foreach ($line in $credentials) { if ($line -like 'password=*') { $Token = $line.Substring(9); break } }
      }
    }
    if (-not $Token) { throw 'set GITHUB_TOKEN/GH_TOKEN or configure a GitHub credential helper' }
    $Headers = @{ Authorization = "Bearer $Token"; 'X-GitHub-Api-Version' = '2022-11-28'; Accept = 'application/vnd.github+json' }
    $repoInfo = Invoke-RestMethod -Uri "https://api.github.com/repos/$PublishRepo" -Headers $Headers -Method Get
    if (-not $ReleasePrerelease) {
      if ($repoInfo.default_branch -cne 'main' -or $repoInfo.private -ne $false -or $repoInfo.full_name -cne $PublishRepo -or $repoInfo.permissions.push -ne $true) {
        throw 'Expected the configured writable public W3I repository. Check ownership, visibility and token access.'
      }
    }
    # A renamed repository answers its old name with a redirect that the POST and
    # upload calls do not follow: use the canonical name from here on.
    if ($repoInfo.full_name -match '^[A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+$' -and $repoInfo.full_name -ne $PublishRepo) {
      Write-Host "note: $PublishRepo now lives at $($repoInfo.full_name); using the new name."
      if ($SourceRepo -eq $PublishRepo) { $SourceRepo = $repoInfo.full_name }
      $PublishRepo = $repoInfo.full_name
    }
    # Opening before the build fails fast on a tag already released with Windows
    # assets or a draft from another commit, and gives macOS the same draft.
    Write-Host 'CORTEX_BUILDER_PHASE=Opening release candidate'
    [void](Open-ReleaseCandidate)
    if ($BuildExe -eq '1' -and $repoInfo.private) { throw 'EXE installer publishing is supported only for public repositories' }
  }
  $env:GITHUB_TOKEN = $null
  $env:GH_TOKEN = $null
  $env:CI = '1'
  $env:CSC_IDENTITY_AUTO_DISCOVERY = 'false'
  $env:NoDefaultCurrentDirectoryInExePath = $null
  $Scratch = Join-Path ([IO.Path]::GetTempPath()) "cortex-windows-release-$([guid]::NewGuid())"
  $buildHome = Join-Path $Scratch 'build-home'
  New-Item -ItemType Directory -Path $buildHome -Force | Out-Null
  # rustup and Cargo must still find the installed toolchain under a disposable HOME.
  if (-not $env:CARGO_HOME) { $env:CARGO_HOME = Join-Path $env:USERPROFILE '.cargo' }
  if (-not $env:RUSTUP_HOME) { $env:RUSTUP_HOME = Join-Path $env:USERPROFILE '.rustup' }
  $env:HOME = $buildHome
  $env:USERPROFILE = $buildHome

  $unpackedName = if ($TargetArch -eq 'x64') { 'win-unpacked' } else { 'win-arm64-unpacked' }
  $UnpackedPath = Join-Path $Root "dist-electron/$unpackedName"
  $ZipPath = Join-Path $Root "W3I-win-$TargetArch.zip"
  $SupportPath = Join-Path $Root 'support.tar.gz'
  $ChecksumsPath = Join-Path $Root 'installer-artifacts.json'
  $ExePath = Join-Path $Root 'dist-win/W3I Installer.exe'
  if (-not $PublishOnly) {
    $stamp = @{ tag = $Version; commit = $Commit; builtAt = (Get-Date).ToUniversalTime().ToString('yyyy-MM-ddTHH:mm:ssZ'); publishRepo = $PublishRepo } | ConvertTo-Json
    $VersionWritten = $true
    [IO.File]::WriteAllText($VersionFile, $stamp, [Text.UTF8Encoding]::new($false))
    if ($env:CORTEX_BUILDER_RELEASE -ne '1') {
      & bun scripts/configure-w3i-release-identity.ts (Join-Path $Root 'package.json')
      if ($LASTEXITCODE -ne 0) { throw 'could not configure the W3I release identity' }
    }
    Write-Host 'CORTEX_BUILDER_PHASE=Installing dependencies'
    & bun install --frozen-lockfile
    if ($LASTEXITCODE -ne 0) { throw 'bun install failed' }
    foreach ($gate in @('verify:cua-driver-installer', 'verify:cua-driver-packaging')) {
      Write-Host "CORTEX_BUILDER_PHASE=$gate"
      & bun run $gate
      if ($LASTEXITCODE -ne 0) { throw "$gate failed" }
    }
    Write-Host "CORTEX_BUILDER_PHASE=Building $PackagedProductName"
    & bun run dist:dir --win "--$TargetArch" --publish never
    if ($LASTEXITCODE -ne 0) { throw 'bun run dist:dir failed' }
    if ($SentrySourceMaps -and $SentryUploadToken) {
      Write-Host 'CORTEX_BUILDER_PHASE=Uploading exact-build Sentry source maps'
      $env:SENTRY_AUTH_TOKEN = $SentryUploadToken
      try {
        $env:SENTRY_LOG_LEVEL = 'error'
        & bun run sentry:upload-sourcemaps --required
        if ($LASTEXITCODE -ne 0) { throw 'Sentry source-map upload failed' }
      } finally {
        Remove-Item Env:SENTRY_AUTH_TOKEN -ErrorAction SilentlyContinue
        Remove-Item Env:SENTRY_LOG_LEVEL -ErrorAction SilentlyContinue
      }
    }
  }

  Write-Host 'CORTEX_BUILDER_PHASE=Verifying packaged application'
  if (-not (Test-Path -LiteralPath $UnpackedPath -PathType Container)) { throw "missing $unpackedName output for $TargetArch" }
  $embedded = Get-Content -LiteralPath (Join-Path $UnpackedPath 'resources/standalone/version.json') -Raw | ConvertFrom-Json
  if ($embedded.tag -cne $Version -or $embedded.commit -cne $Commit -or $embedded.publishRepo -cne $PublishRepo) { throw 'packaged tag/commit/publishRepo does not match this release' }
  $env:CORTEX_UNPACKED_APP = $UnpackedPath
  $env:CORTEX_TRANSCRIPT_PARSER_ORACLE = '1'
  $BuildNodeOptions = $env:NODE_OPTIONS
  # Packaged Electron rejects --max-old-space-size and other NODE_OPTIONS.
  Remove-Item Env:NODE_OPTIONS -ErrorAction SilentlyContinue
  try {
    & node scripts/verify-windows-unpacked.mjs $UnpackedPath
    if ($LASTEXITCODE -ne 0) { throw 'Windows unpacked smoke failed' }
    & node scripts/verify-git-review-packaged.mjs $UnpackedPath --expected-commit $Commit
    if ($LASTEXITCODE -ne 0) { throw 'packaged Git review contract failed' }
    & node scripts/verify-session-transcript-worker-unpacked.mjs
    if ($LASTEXITCODE -ne 0) { throw 'packaged transcript worker smoke failed' }
    & node scripts/verify-trading-safety-packaged.mjs $UnpackedPath
    if ($LASTEXITCODE -ne 0) { throw 'packaged trading safety failed' }
  } finally { $env:NODE_OPTIONS = $BuildNodeOptions }

  if (-not $PublishOnly) {
    Write-Host 'CORTEX_BUILDER_PHASE=Packaging release assets'
    New-ReleaseZip $UnpackedPath $ZipPath
    & node scripts/verify-support-bundle.mjs
    if ($LASTEXITCODE -ne 0) { throw 'support bundle verification failed' }
    & node scripts/build-support-bundle.mjs $SupportPath
    if ($LASTEXITCODE -ne 0) { throw 'support bundle build failed' }
    $checksums = [ordered]@{
      "W3I-win-$TargetArch.zip" = (Get-FileHash -LiteralPath $ZipPath -Algorithm SHA256).Hash.ToLowerInvariant()
      'support.tar.gz' = (Get-FileHash -LiteralPath $SupportPath -Algorithm SHA256).Hash.ToLowerInvariant()
      'install.ps1' = (Get-FileHash -LiteralPath $InstallAsset -Algorithm SHA256).Hash.ToLowerInvariant()
    }
    if ($BuildExe -eq '1') {
      Write-Host 'CORTEX_BUILDER_PHASE=Building EXE installer'
      Remove-Item -LiteralPath $ExePath -Force -ErrorAction SilentlyContinue
      & $ExeBuilder -Arch "win-$TargetArch"
      if ($LASTEXITCODE -ne 0 -or -not (Test-Path -LiteralPath $ExePath -PathType Leaf)) { throw 'EXE builder failed to produce W3I Installer.exe' }
      $checksums['W3I-Installer.exe'] = (Get-FileHash -LiteralPath $ExePath -Algorithm SHA256).Hash.ToLowerInvariant()
    }
    [IO.File]::WriteAllText($ChecksumsPath, ($checksums | ConvertTo-Json), [Text.UTF8Encoding]::new($false))
  }
  & node scripts/verify-windows-release-artifacts.mjs $Root $Tag $Commit $PublishRepo $TargetArch $InstallAsset $PackagedAppId $PackagedProductName 'W3I'
  if ($LASTEXITCODE -ne 0) { throw 'Windows release artifact verification failed' }
  if ($BuildExe -eq '1' -and -not (Test-Path -LiteralPath $ExePath -PathType Leaf)) { throw 'missing EXE installer; rebuild with BUILD_EXE=1' }
  if ($BuildExe -eq '1') {
    $declaration = Get-Content -LiteralPath $ChecksumsPath -Raw | ConvertFrom-Json
    if ($declaration.'W3I-Installer.exe' -cne (Get-FileHash -LiteralPath $ExePath -Algorithm SHA256).Hash.ToLowerInvariant()) { throw 'EXE installer checksum mismatch; rebuild with BUILD_EXE=1' }
  }
  Assert-ReleaseSourceClean
  $Head = git rev-parse HEAD
  if ($LASTEXITCODE -ne 0 -or $Head -ne $Commit) { throw 'HEAD changed during release' }
  if ($BuildOnly) { Write-Host "Build complete: $ZipPath"; return }
  Write-Host 'CORTEX_BUILDER_PHASE=Uploading to release candidate'
  # Re-open after the build: it re-checks the source marker and joins a draft
  # the macOS run may have created meanwhile.
  $Candidate = Open-ReleaseCandidate
  $ReleaseId = [long]$Candidate.id
  $appAsset = Publish-Asset $ReleaseId $ZipPath "W3I-win-$TargetArch.zip"
  # support.tar.gz is shared with macOS and built from this same commit. The
  # first platform to upload it wins; keep one already on the release (finalize
  # matches the checksum declaration to it) instead of swapping it under
  # installs that are downloading it.
  $supportAsset = Invoke-ReleaseCandidate @('asset', '--repo', $PublishRepo, '--id', "$ReleaseId", '--name', 'support.tar.gz')
  if ($supportAsset) { Write-Host "kept existing $($supportAsset.browser_download_url)" }
  else { $supportAsset = Publish-Asset $ReleaseId $SupportPath 'support.tar.gz' }
  $installAsset = Publish-Asset $ReleaseId $InstallAsset 'install.ps1'
  $exeAsset = $null
  if ($BuildExe -eq '1') { $exeAsset = Publish-Asset $ReleaseId $ExePath 'W3I-Installer.exe' }
  # Publish the declaration after every artifact has a verified readback; the
  # release candidate treats it as "Windows finished".
  [void](Publish-Asset $ReleaseId $ChecksumsPath 'installer-artifacts.json')
  Write-Host 'CORTEX_BUILDER_PHASE=Publishing GitHub release'
  $Status = Invoke-ReleaseCandidate @('finalize', '--repo', $PublishRepo, '--id', "$ReleaseId", '--tag', $Tag, '--product', 'W3I',
    '--require', $ReleaseRequire, '--installers', $(if ($repoInfo.private -or $PublishPrerelease) { 'false' } else { 'true' }), '--prerelease', $(if ($PublishPrerelease) { 'true' } else { 'false' }))
  $ReleaseUrl = $Status.url
  $result = @{ repo = $PublishRepo; sourceRepo = $SourceRepo; tag = $Tag; commit = $Commit; releaseUrl = $ReleaseUrl; private = $repoInfo.private; published = $Status.published; waitingFor = @($Status.waiting); assets = @{ app = $appAsset; support = $supportAsset; install = $installAsset; exe = $exeAsset } } | ConvertTo-Json -Depth 10 -Compress
  Write-Host $ReleaseUrl
  Write-Host "CORTEX_BUILDER_RESULT=$result"
} finally {
  $SentryUploadToken = $null
  Remove-Item Env:SENTRY_AUTH_TOKEN -ErrorAction SilentlyContinue
  try {
    if ($VersionWritten) { [IO.File]::WriteAllBytes($VersionFile, $VersionBytes) }
  } finally {
    try {
      foreach ($name in $EnvironmentBackup.Keys) {
        if ($null -eq $EnvironmentBackup[$name]) { Remove-Item -LiteralPath "Env:$name" -ErrorAction SilentlyContinue }
        else { [Environment]::SetEnvironmentVariable($name, $EnvironmentBackup[$name], 'Process') }
      }
      Set-Location -LiteralPath $OriginalLocation.Path
    } finally {
      if ($ReleaseLock) { $ReleaseLock.Dispose() }
      if ($Scratch) {
        $resolvedScratch = [IO.Path]::GetFullPath($Scratch)
        $tempRoot = [IO.Path]::GetFullPath([IO.Path]::GetTempPath()).TrimEnd('\') + '\'
        if ($resolvedScratch.StartsWith($tempRoot, [StringComparison]::OrdinalIgnoreCase) -and (Split-Path -Leaf $resolvedScratch) -like 'cortex-windows-release-*') { Remove-Item -LiteralPath $resolvedScratch -Recurse -Force -ErrorAction SilentlyContinue }
      }
    }
  }
}
