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
# Exercise the actual installer credential decision in a local scope.
$policy = $ast.Find({ param($node) $node -is [System.Management.Automation.Language.IfStatementAst] -and
    $node.Extent.Text.StartsWith('if ($PUBLIC_REPO -eq $W3iDist') }, $true)
if (-not $policy) { throw 'Missing public repository policy' }
& {
  $W3iDist = 'test/channel'
  $PUBLIC_REPO = $REPO = $W3iDist
  $TOKEN = 'expired'
  . ([scriptblock]::Create($policy.Extent.Text))
  if ($TOKEN) { throw 'Official W3I inherited credentials' }
  $PUBLIC_REPO = $REPO = 'test/custom'
  $TOKEN = 'custom'
  . ([scriptblock]::Create($policy.Extent.Text))
  if ($TOKEN -ne 'custom') { throw 'Custom channel lost credentials' }
}
$APP_ZIP = 'W3I-win-x64.zip'
$SUPPORT_TAR = 'support.tar.gz'

function Release ($tag, $names, $draft = $false, $prerelease = $false) {
  @{ url = 'https://api.github.com/repos/test/channel/releases/1'; tag_name = $tag; draft = $draft; prerelease = $prerelease; assets = @($names | ForEach-Object { @{ name = $_; state = 'uploaded'; size = 4; digest = 'sha256:' + ('a' * 64) } }) }
}
$complete = @($APP_ZIP, $SUPPORT_TAR, 'install.ps1')
$script:pages = @{}
$script:calls = @()
function Invoke-RestMethod ($Uri, $Headers, $TimeoutSec) {
  if ($Uri -notmatch '^https://api.github.com/repos/test/channel/releases\?per_page=100&page=(\d+)$') { throw "Unexpected URL: $Uri" }
  if ($Headers.ContainsKey('Authorization')) { throw 'Unexpected release credentials' }
  $script:calls += $Uri
  if ($script:fail) { throw 'HTTP 403' }
  # Match Invoke-RestMethod: the JSON array is one object on the pipeline.
  Write-Output -NoEnumerate $script:pages[[int]$Matches[1]]
}
$script:pages[1] = @(
  (Release 'w3i-v5.0.0' @('Cortex-arm64.zip', $SUPPORT_TAR, 'install.sh')),
  (Release 'w3i-v4.0.0' $complete $true),
  (Release 'w3i-v3.0.0' $complete $false $true),
  (Release 'w3i-v2.0.0' @($APP_ZIP, 'install.ps1')),
  (Release 'w3i-v1.0.0' $complete)
)
$selected = Get-WindowsRelease -Repository 'test/channel' -RequiredAssets $complete
if ($selected.tag_name -ne 'w3i-v1.0.0') { throw 'Did not skip macOS/draft/prerelease/incomplete builds' }
# Release uploads are not eligible until all assets have finished uploading.
$script:pages[1][0] = Release 'w3i-v6.0.0' $complete
$script:pages[1][0].assets[0].state = 'new'
if ((Get-WindowsRelease -Repository 'test/channel' -RequiredAssets $complete).tag_name -ne 'w3i-v1.0.0') { throw 'Selected an unfinished upload' }
# The compatible build can be on an older page.
$script:pages[1] = @(1..100 | ForEach-Object { Release "mac-v$_" @('install.sh') })
$script:pages[2] = @((Release 'w3i-v1.0.0' $complete))
if ((Get-WindowsRelease -Repository 'test/channel' -RequiredAssets $complete).tag_name -ne 'w3i-v1.0.0') { throw 'Pagination failed' }
$script:pages[2] = @()
$emptyRejected = $false
try { Get-WindowsRelease -Repository 'test/channel' -RequiredAssets $complete } catch { $emptyRejected = $_.Exception.Message -like 'No complete stable Windows release*' }
if (-not $emptyRejected) { throw 'Expected missing compatible release to stop clearly' }
$APP_ZIP = 'W3I-win-arm64.zip'
$script:pages[1] = @(
  (Release 'w3i-v2.0.0' $complete),
  (Release 'w3i-v1.0.0' @($APP_ZIP, $SUPPORT_TAR, 'install.ps1'))
)
if ((Get-WindowsRelease -Repository 'test/channel' -RequiredAssets @($APP_ZIP, $SUPPORT_TAR, 'install.ps1')).tag_name -ne 'w3i-v1.0.0') { throw 'An x64-only release must not hide the ARM64 build' }
$APP_ZIP = 'W3I-win-x64.zip'
$script:pages[1] = @(
  (Release 'w3i-v3.0.0' @('W3I-arm64.zip', $SUPPORT_TAR, 'install.sh')),
  (Release 'cortex-v2.0.0' $complete),
  (Release 'w3i-v1.0.0' @($APP_ZIP, $SUPPORT_TAR, 'install.ps1'))
)
if ((Get-WindowsRelease -Repository 'test/channel' -RequiredAssets @($APP_ZIP, $SUPPORT_TAR, 'install.ps1')).tag_name -ne 'w3i-v1.0.0') { throw 'W3I must skip macOS-only and Cortex archives' }
$script:pages[1][2].url = 'https://api.github.com/repos/wrong/channel/releases/1'
$wrongRepo = $false
try { Get-WindowsRelease -Repository 'test/channel' -RequiredAssets $complete } catch { $wrongRepo = $_.Exception.Message -like '*repository mismatch*' }
if (-not $wrongRepo) { throw 'Accepted release from another repository' }
$script:fail = $true
$threw = $false
try { Get-WindowsRelease -Repository 'test/channel' -RequiredAssets $complete } catch { $threw = $true }
if (-not $threw) { throw 'API errors must propagate' }
Write-Host 'Windows release selection verification passed.'
