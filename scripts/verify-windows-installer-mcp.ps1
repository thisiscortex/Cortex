[CmdletBinding()]
param([switch]$ChildFixture, [string]$NodeExe, [string]$Scratch)
$ErrorActionPreference = 'Stop'
$root = Split-Path $PSScriptRoot -Parent
if ($ChildFixture) {
  $tokens = $null; $errors = $null
  $ast = [Management.Automation.Language.Parser]::ParseFile((Join-Path $root 'install.ps1'), [ref]$tokens, [ref]$errors)
  if ($errors.Count) { throw 'Installer syntax errors.' }
  foreach ($name in @('Ok', 'Warn', 'Invoke-ComputerControlSelftest')) {
    $function = $ast.Find({ param($node) $node -is [Management.Automation.Language.FunctionDefinitionAst] -and $node.Name -eq $name }, $true)
    if (-not $function) { throw "Missing installer function: $name" }
    . ([scriptblock]::Create($function.Extent.Text))
  }
  $server = Join-Path $Scratch 'server with spaces.mjs'
  if (Invoke-ComputerControlSelftest $NodeExe (Join-Path $Scratch 'failure with spaces.cjs') $server) { throw 'A failed optional selftest was reported as healthy.' }
  if ($ErrorActionPreference -ne 'Stop') { throw 'Caller error policy was not restored.' }
  if (-not (Invoke-ComputerControlSelftest $NodeExe (Join-Path $Scratch 'success with stderr.cjs') $server)) { throw 'stderr with exit 0 was incorrectly treated as failure.' }
  if (Invoke-ComputerControlSelftest (Join-Path $Scratch 'missing-node.exe') (Join-Path $Scratch 'failure with spaces.cjs') $server) { throw 'Missing Node was reported as healthy.' }
  if ($ErrorActionPreference -ne 'Stop') { throw 'Missing Node changed the caller error policy.' }
  Write-Host 'optional MCP continuation fixture passed'
  exit 0
}

$NodeExe = (Get-Command node.exe -CommandType Application -ErrorAction Stop | Select-Object -First 1).Source
$Scratch = Join-Path ([IO.Path]::GetTempPath()) ('cortex-installer-mcp-' + [Guid]::NewGuid().ToString('N'))
$utf8 = [Text.UTF8Encoding]::new($false)
New-Item -ItemType Directory -Path $Scratch | Out-Null
try {
  $failedFixture = @'
const assert = require('node:assert/strict');
assert.equal(process.argv[2], '--node');
assert.equal(process.argv[3], process.execPath);
assert.equal(process.argv[4], '--server');
assert.ok(process.argv[5].endsWith('server with spaces.mjs'));
console.error('fixture underlying MCP server error\nsecond diagnostic line');
process.exit(1);
'@
  [IO.File]::WriteAllText((Join-Path $Scratch 'failure with spaces.cjs'), $failedFixture, $utf8)
  [IO.File]::WriteAllText((Join-Path $Scratch 'success with stderr.cjs'), "console.error('fixture harmless stderr'); process.exit(0);", $utf8)
  foreach ($hostName in @('powershell.exe', 'pwsh.exe')) {
    $hostExe = (Get-Command $hostName -CommandType Application -ErrorAction Stop | Select-Object -First 1).Source
    $output = @(& $hostExe -NoProfile -ExecutionPolicy RemoteSigned -File $PSCommandPath -ChildFixture -NodeExe $NodeExe -Scratch $Scratch 2>&1)
    $code = $LASTEXITCODE
    $text = $output | Out-String
    if ($code -ne 0 -or $text -notmatch 'optional MCP continuation fixture passed') { throw "$hostName MCP fixture failed: $text" }
    if ($text -notmatch 'fixture underlying MCP server error' -or $text -notmatch 'second diagnostic line') { throw "$hostName discarded selftest stderr: $text" }
    if ($text -notmatch 'computer-control selftest failed \(code 1\)') { throw "$hostName discarded the failing exit code." }
    Write-Host "$hostName optional MCP fixture passed: full stderr, exit-code checks, continuation, restored policy, missing Node, spaced paths."
  }
} finally {
  $resolved = [IO.Path]::GetFullPath($Scratch)
  $allowed = [IO.Path]::GetFullPath([IO.Path]::GetTempPath()).TrimEnd('\') + '\'
  if (-not $resolved.StartsWith($allowed, [StringComparison]::OrdinalIgnoreCase) -or (Split-Path $resolved -Leaf) -notlike 'cortex-installer-mcp-*') { throw 'Unsafe MCP fixture cleanup.' }
  Remove-Item -LiteralPath $resolved -Recurse -Force
}
