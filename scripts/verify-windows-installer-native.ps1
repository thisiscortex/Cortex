[CmdletBinding()]
param()
$ErrorActionPreference = 'Stop'
$root = Split-Path $PSScriptRoot -Parent
$distRepo = (Get-Content -Raw -LiteralPath (Join-Path $root 'products/w3i/profile.json') | ConvertFrom-Json).release.distributionRepository
$scratch = Join-Path $root ('installer-win\obj\fixture-' + [Guid]::NewGuid().ToString('N'))
$fixtureProject = Join-Path $root 'installer-win\tests\FixtureHarness.csproj'
$marker = Join-Path $scratch 'approved.txt'
New-Item -ItemType Directory -Force -Path $scratch | Out-Null
$previousChannel = @{}
foreach ($variable in @('CORTEX_VERSION', 'CORTEX_LOCAL_DIR', 'CORTEX_SOURCE_REPO', 'CORTEX_PUBLIC_REPO', 'CORTEX_IN_APP_UPDATE', 'GH_TOKEN')) {
  $previousChannel[$variable] = [Environment]::GetEnvironmentVariable($variable, 'Process')
}
try {
  $env:CORTEX_VERSION = 'cortex-v1.0.160'
  $env:CORTEX_LOCAL_DIR = 'C:\stale-version-160'
  $env:CORTEX_SOURCE_REPO = 'wrong/old-channel'
  $env:CORTEX_PUBLIC_REPO = 'wrong/old-channel'
  $env:CORTEX_IN_APP_UPDATE = '1'
  $env:GH_TOKEN = 'fixture-not-a-token'
  if ($distRepo -notmatch '^[A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+$') { throw 'Invalid W3I repository' }
  $fixtureScript = @'
if ($env:CORTEX_SOURCE_REPO -or $env:CORTEX_VERSION -or $env:CORTEX_LOCAL_DIR -or $env:GH_TOKEN -or $env:CORTEX_IN_APP_UPDATE -or $env:CORTEX_PUBLIC_REPO -ne '__REPO__') { throw 'Graphical child inherited stale release selection.' }
[IO.File]::WriteAllText('__MARKER__', 'approved')
if (-not (Get-FileHash -LiteralPath '__MARKER__' -Algorithm SHA256).Hash) { throw 'Windows PowerShell module lookup failed.' }
Write-Output 'fixture completed'; [Console]::Error.WriteLine('fixture stderr detail'); exit 0
'@.Replace('__REPO__', $distRepo).Replace('__MARKER__', $marker.Replace("'", "''"))
  $utf8 = [Text.UTF8Encoding]::new($false)
  [IO.File]::WriteAllText((Join-Path $scratch 'install.ps1'), $fixtureScript, $utf8)
  [IO.File]::WriteAllText((Join-Path $scratch 'setup.ps1'), '# harmless fixture', $utf8)
  Copy-Item -LiteralPath (Join-Path $root 'products\w3i\profile.json') -Destination (Join-Path $scratch 'product-profile.json')
  $hashes = [ordered]@{}
  foreach ($file in @('install.ps1', 'setup.ps1', 'product-profile.json')) {
    $hashes[$file] = (Get-FileHash -LiteralPath (Join-Path $scratch $file) -Algorithm SHA256).Hash
  }
  [IO.File]::WriteAllText((Join-Path $scratch 'payload-sha256.json'), ($hashes | ConvertTo-Json), $utf8)
  & dotnet run --project $fixtureProject -c Release "-p:FixturePayloadDir=$scratch" -- $marker
  if ($LASTEXITCODE -ne 0) { throw 'Native installer fixture failed.' }
  # A failing child must retain stdout, stderr and the exit code after closure.
  [IO.File]::Delete($marker)
  [IO.File]::WriteAllText((Join-Path $scratch 'install.ps1'), ($fixtureScript -replace 'exit 0$', 'exit 1'), $utf8)
  $hashes['install.ps1'] = (Get-FileHash -LiteralPath (Join-Path $scratch 'install.ps1') -Algorithm SHA256).Hash
  [IO.File]::WriteAllText((Join-Path $scratch 'payload-sha256.json'), ($hashes | ConvertTo-Json), $utf8)
  & dotnet run --project $fixtureProject -c Release "-p:FixturePayloadDir=$scratch" -- $marker failure
  if ($LASTEXITCODE -ne 0) { throw 'Native installer failure-log fixture failed.' }
  # Rebuild with an intentionally corrupted bundled checksum and prove no run.
  $hashes['install.ps1'] = '0' * 64
  [IO.File]::WriteAllText((Join-Path $scratch 'payload-sha256.json'), ($hashes | ConvertTo-Json), $utf8)
  & dotnet run --project $fixtureProject -c Release "-p:FixturePayloadDir=$scratch" -- $marker reject
  if ($LASTEXITCODE -ne 0) { throw 'Native installer checksum rejection failed.' }
} finally {
  foreach ($variable in $previousChannel.Keys) {
    [Environment]::SetEnvironmentVariable($variable, $previousChannel[$variable], 'Process')
  }
  $resolved = [IO.Path]::GetFullPath($scratch)
  $allowed = [IO.Path]::GetFullPath((Join-Path $root 'installer-win\obj')).TrimEnd('\') + '\'
  if (-not $resolved.StartsWith($allowed, [StringComparison]::OrdinalIgnoreCase)) { throw 'Unsafe native verifier cleanup.' }
  if (Test-Path -LiteralPath $resolved) { Remove-Item -LiteralPath $resolved -Recurse -Force }
}
