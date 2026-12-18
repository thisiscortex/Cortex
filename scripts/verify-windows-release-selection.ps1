$ErrorActionPreference = 'Stop'
# Load only the release selector and its validator, never install/preflight.
$source = Get-Content -Raw -LiteralPath (Join-Path $PSScriptRoot '../install.ps1')
$tokens = $null
$errors = $null
$ast = [System.Management.Automation.Language.Parser]::ParseInput($source, [ref]$tokens, [ref]$errors)
if ($errors.Count) { throw 'install.ps1 has syntax errors' }
foreach ($functionName in @('Test-WindowsRelease', 'Get-WindowsRelease')) {
  $selector = $ast.Find({ param($node) $node -is [System.Management.Automation.Language.FunctionDefinitionAst] -and $node.Name -eq $functionName }, $true)
  if (-not $selector) { throw "Missing release function: $functionName" }
  . ([scriptblock]::Create($selector.Extent.Text))
}
if ($source -match 'Authorization\s*=|\$TOKEN\b|gh\.exe (api|release|auth)') { throw 'Unexpected installer authentication' }
$start = $source.IndexOf('# Keep inherited publishing')
$end = $source.IndexOf('# The graphical installer')
$clearCredentials = [scriptblock]::Create($source.Substring($start, $end - $start))
foreach ($key in 'GH_TOKEN', 'GITHUB_TOKEN', 'CORTEX_TOKEN') {
  $old = [Environment]::GetEnvironmentVariable($key)
  try {
    [Environment]::SetEnvironmentVariable($key, 'expired')
    & $clearCredentials
    if ([Environment]::GetEnvironmentVariable($key)) { throw "Installer inherited $key" }
  } finally {
    [Environment]::SetEnvironmentVariable($key, $old)
  }
}
$APP_ZIP = 'Cortex-win-x64.zip'
$SUPPORT_TAR = 'support.tar.gz'

function Release ($tag, $names, $draft = $false, $prerelease = $false) {
  @{ tag_name = $tag; draft = $draft; prerelease = $prerelease; assets = @($names | ForEach-Object { @{ name = $_; state = 'uploaded'; size = 4; digest = 'sha256:' + ('a' * 64) } }) }
}
$complete = @($APP_ZIP, $SUPPORT_TAR, 'install.ps1')
$script:pages = @{}
$script:calls = @()
function Invoke-RestMethod ($Uri, $Headers, $TimeoutSec) {
  if ($Uri -notmatch '^https://api.github.com/repos/test/channel/releases\?per_page=100&page=(\d+)$') { throw "Unexpected URL: $Uri" }
  $script:calls += $Uri
  if ($script:fail) { throw 'HTTP 403' }
  # Match Invoke-RestMethod: the JSON array is one object on the pipeline.
  Write-Output -NoEnumerate $script:pages[[int]$Matches[1]]
}
$script:pages[1] = @(
  (Release 'cortex-v5' @('Cortex-arm64.zip', $SUPPORT_TAR, 'install.sh')),
  (Release 'cortex-v4' $complete $true),
  (Release 'cortex-v3' $complete $false $true),
  (Release 'cortex-v2' @($APP_ZIP, 'install.ps1')),
  (Release 'cortex-v1' $complete)
)
$selected = Get-WindowsRelease -Repository 'test/channel' -RequiredAssets $complete
if ($selected.tag_name -ne 'cortex-v1') { throw 'Did not skip macOS/draft/prerelease/incomplete builds' }
# Release uploads are not eligible until all assets have finished uploading.
$script:pages[1][0] = Release 'cortex-v6' $complete
$script:pages[1][0].assets[0].state = 'new'
if ((Get-WindowsRelease -Repository 'test/channel' -RequiredAssets $complete).tag_name -ne 'cortex-v1') { throw 'Selected an unfinished upload' }
# The compatible build can be on an older page.
$script:pages[1] = @(1..100 | ForEach-Object { Release "mac-v$_" @('install.sh') })
$script:pages[2] = @((Release 'cortex-v1' $complete))
if ((Get-WindowsRelease -Repository 'test/channel' -RequiredAssets $complete).tag_name -ne 'cortex-v1') { throw 'Pagination failed' }
$script:pages[2] = @()
$emptyRejected = $false
try { Get-WindowsRelease -Repository 'test/channel' -RequiredAssets $complete } catch { $emptyRejected = $_.Exception.Message -like 'No complete stable Windows release*' }
if (-not $emptyRejected) { throw 'Expected missing compatible release to stop clearly' }
$APP_ZIP = 'Cortex-win-arm64.zip'
$script:pages[1] = @(
  (Release 'cortex-v2' $complete),
  (Release 'cortex-v1' @($APP_ZIP, $SUPPORT_TAR, 'install.ps1'))
)
if ((Get-WindowsRelease -Repository 'test/channel' -RequiredAssets @($APP_ZIP, $SUPPORT_TAR, 'install.ps1')).tag_name -ne 'cortex-v1') { throw 'An x64-only release must not hide the ARM64 build' }
$script:fail = $true
$threw = $false
try { Get-WindowsRelease -Repository 'test/channel' -RequiredAssets $complete } catch { $threw = $true }
if (-not $threw) { throw 'API errors must propagate' }
Write-Host 'Windows release selection verification passed.'
