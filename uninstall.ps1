# Cortex - Windows uninstaller. Counterpart of install.ps1.
#
# Registered by install.ps1 as the Settings -> Apps "Uninstall" command, and
# shipped in the support bundle (<data dir>\uninstall.ps1). Run directly with:
#   powershell -NoProfile -ExecutionPolicy Bypass -File "%LOCALAPPDATA%\Programs\Cortex\uninstall.ps1"
#
# Removes only what a Cortex install owns, using <data dir>\install-footprint.tsv
# (written by install.ps1) as the ownership record:
#   - the app directory, its Start Menu/Desktop shortcuts, notification identity
#     and Settings -> Apps registry keys
#   - the data dir, <data dir>.env and %APPDATA%\<product> (unless -KeepData)
#   - User PATH entries the installer added
#   - skills Cortex copied into Codex/Claude (Obsidian, MCP Creator; marker-owned only)
#   - Docker Compose stacks whose compose file lives inside the data dir
#   - processes whose executable lives inside the app or data dir
# It never touches provider CLIs, their sign-ins or transcripts (~\.claude,
# ~\.codex, ~\.gemini, ...), winget packages or Chrome. The Bun and Node the
# installer downloaded are removed only with -RemoveRuntimes.
#
#   -KeepData        keep the data dir, .env and userData
#   -RemoveRuntimes  also remove the Bun/Node the installer downloaded
#   -Product NAME    product to remove (default Cortex; e.g. W3I)
#   -DryRun          print what would happen and change nothing
#   -Yes             do not ask for confirmation
# Env: CORTEX_DATA_DIR pins the data dir (same as install.ps1).

#Requires -Version 5.1
param(
  [switch]$KeepData,
  [switch]$RemoveRuntimes,
  [switch]$DryRun,
  [switch]$Yes,
  [string]$Product = 'Cortex'
)
$ErrorActionPreference = 'Stop'
try { [Console]::OutputEncoding = [System.Text.UTF8Encoding]::new() } catch {}

function Ok   ($m) { Write-Host "  $([char]0x2713) $m" -ForegroundColor Green }
function Warn ($m) { Write-Host "  ! $m" -ForegroundColor Yellow }
function Step ($m) { Write-Host ""; Write-Host "$([char]0x25B6) $m" -ForegroundColor White }
function Die  ($m) { Write-Host "$([char]0x2717) $m" -ForegroundColor Red; if (-not $Yes) { Read-Host 'Press Enter to close' | Out-Null }; exit 1 }

# Run a mutation, or only describe it under -DryRun.
function Invoke-Change {
  param([string]$Description, [scriptblock]$Action)
  if ($DryRun) { Write-Host "    would: $Description"; return $true }
  try { & $Action; return $true } catch { Warn "$Description failed: $($_.Exception.Message)"; return $false }
}

function Test-Under {
  param([string]$Path, [string]$Root)
  if (-not $Path -or -not $Root) { return $false }
  $full = [IO.Path]::GetFullPath($Path).TrimEnd('\')
  $base = [IO.Path]::GetFullPath($Root).TrimEnd('\') + '\'
  return $full.StartsWith($base, [StringComparison]::OrdinalIgnoreCase)
}
function Test-SamePath {
  param([string]$A, [string]$B)
  if (-not $A -or -not $B) { return $false }
  return [string]::Equals([IO.Path]::GetFullPath($A).TrimEnd('\'), [IO.Path]::GetFullPath($B).TrimEnd('\'), [StringComparison]::OrdinalIgnoreCase)
}

if ($env:OS -ne 'Windows_NT') { Die 'This uninstaller is Windows-only. On macOS run uninstall.sh.' }
if ($Product -notmatch '^[A-Za-z0-9][A-Za-z0-9 ]{0,63}$') { Die 'Invalid -Product name.' }
Set-Location -LiteralPath $env:TEMP   # never hold the app or data dir open

# -- Resolve what belongs to this install --------------------------------------
$stateName = if ($Product -eq 'Cortex') { '.cortex-ai-sessions' } else { '.cortex-ai-sessions-' + (($Product.ToLowerInvariant() -replace '[^a-z0-9]+', '-').Trim('-')) }
$DATA_DIR = if ($env:CORTEX_DATA_DIR) { [IO.Path]::GetFullPath($env:CORTEX_DATA_DIR).TrimEnd('\') } else { Join-Path $env:USERPROFILE $stateName }
if (Test-SamePath $DATA_DIR $env:USERPROFILE) { Die "Refusing to treat $env:USERPROFILE as the data dir." }
$FOOTPRINT = Join-Path $DATA_DIR 'install-footprint.tsv'

$INSTALL_DIR = Join-Path $env:LOCALAPPDATA "Programs\$Product"
$CONFIG = "$DATA_DIR.env"
$USERDATA = Join-Path $env:APPDATA $Product
$installedAppLauncherName = if ($Product -eq 'W3I') { 'Web3Intelligence Apps' } else { "$Product Apps" }
$INSTALLED_APP_LAUNCHERS = Join-Path $env:APPDATA "Microsoft\Windows\Start Menu\Programs\$installedAppLauncherName"
$records = @()
$hasFootprint = $false
if ((Test-Path -LiteralPath $FOOTPRINT -PathType Leaf) -and -not (Get-Item -LiteralPath $FOOTPRINT -Force).LinkType) {
  $hasFootprint = $true
  foreach ($line in Get-Content -LiteralPath $FOOTPRINT) {
    if (-not $line -or $line.StartsWith('#')) { continue }
    $fields = $line -split "`t"
    switch ($fields[0]) {
      'product'  { $Product = $fields[1] }
      'app'      { $INSTALL_DIR = $fields[1] }
      'config'   { $CONFIG = $fields[1] }
      'userdata' { $USERDATA = $fields[1] }
      default    { $records += , $fields }
    }
  }
}
$installedAppLauncherName = if ($Product -eq 'W3I') { 'Web3Intelligence Apps' } else { "$Product Apps" }
$INSTALLED_APP_LAUNCHERS = Join-Path $env:APPDATA "Microsoft\Windows\Start Menu\Programs\$installedAppLauncherName"

# Without a footprint the app dir is only a default guess. Guess only for the
# product's own default data dir: a pinned dir of another build (a development
# instance) must never resolve to %LOCALAPPDATA%\Programs\<product>.
if (-not $hasFootprint -and -not (Test-SamePath $DATA_DIR (Join-Path $env:USERPROFILE $stateName))) {
  Die "No install footprint in $DATA_DIR and it is not ${Product}'s default data dir - refusing to guess which app to remove."
}
# The install dir is shared by every profile path that could be passed in; without a
# footprint, a data dir with no settings.json proves nothing about the installed app.
if (-not $hasFootprint -and -not (Test-Path -LiteralPath (Join-Path $DATA_DIR 'settings.json') -PathType Leaf)) {
  Die "No install footprint and no settings.json in $DATA_DIR - refusing to guess that $Product belongs to it."
}

# The footprint is a file in the user's profile: validate every path against
# the shapes install.ps1 writes before anything is deleted.
$programs = Join-Path $env:LOCALAPPDATA 'Programs'
if (-not (Test-Under $INSTALL_DIR $programs) -or ((Split-Path -Leaf $INSTALL_DIR) -ne $Product) -or
    ((Test-Path -LiteralPath $INSTALL_DIR) -and (Get-Item -LiteralPath $INSTALL_DIR -Force).LinkType)) { Die "Footprint names an unexpected app dir: $INSTALL_DIR" }
if (-not (Test-SamePath $CONFIG "$DATA_DIR.env")) { Die "Footprint names an unexpected config file: $CONFIG" }
if (-not (Test-SamePath (Split-Path -Parent $USERDATA) $env:APPDATA) -or (Split-Path -Leaf $USERDATA) -notmatch '^[A-Za-z0-9][A-Za-z0-9 ]*$') { Die "Footprint names an unexpected userData dir: $USERDATA" }
if (-not $env:CORTEX_DATA_DIR -and (Split-Path -Leaf $DATA_DIR) -notmatch '^\.cortex-ai-sessions(-[a-z0-9-]+)?$') { Die "Unexpected data dir name: $DATA_DIR" }
if ((Test-Path -LiteralPath $DATA_DIR) -and (Get-Item -LiteralPath $DATA_DIR -Force).LinkType) { Die "The data dir must not be a symlink or junction: $DATA_DIR" }

$appPresent = Test-Path -LiteralPath $INSTALL_DIR
$dataPresent = Test-Path -LiteralPath $DATA_DIR
if (-not ($appPresent -or $dataPresent -or (Test-Path -LiteralPath $CONFIG) -or (Test-Path -LiteralPath $USERDATA))) {
  Die "Nothing to uninstall: neither $INSTALL_DIR nor $DATA_DIR exists."
}
$otherProducts = @(Get-ChildItem -LiteralPath $env:USERPROFILE -Directory -Force -Filter '.cortex-ai-sessions*' -ErrorAction SilentlyContinue |
  Where-Object { $_.Name -match '^\.cortex-ai-sessions(-[a-z0-9-]+)?$' -and -not (Test-SamePath $_.FullName $DATA_DIR) } | ForEach-Object { $_.FullName })
$codexSkills = Join-Path $(if ($env:CODEX_HOME) { $env:CODEX_HOME } else { Join-Path $env:USERPROFILE '.codex' }) 'skills'

function Get-Records { param([string]$Kind) @($records | Where-Object { $_[0] -eq $Kind }) }
function Get-Size { param([string]$Path) try { '{0:N0} MB' -f ((Get-ChildItem -LiteralPath $Path -Recurse -File -Force -ErrorAction SilentlyContinue | Measure-Object Length -Sum).Sum / 1MB) } catch { '?' } }

# -- Plan ----------------------------------------------------------------------
Write-Host "$Product - uninstaller$(if ($DryRun) { ' (dry run)' })"
Step 'Plan'
if ($hasFootprint) { Ok "ownership record: $FOOTPRINT" } else { Warn 'no install footprint (installed before footprints existed) - removing only the default locations' }
if ($appPresent) { Write-Host "  remove app:        $INSTALL_DIR ($(Get-Size $INSTALL_DIR))" }
if ($KeepData) { Write-Host "  keep data:         $DATA_DIR, $CONFIG, $USERDATA" }
else {
  if ($dataPresent) { Write-Host "  remove data:       $DATA_DIR ($(Get-Size $DATA_DIR)) - sessions index, settings, App Store apps, models" }
  if (Test-Path -LiteralPath $CONFIG) { Write-Host "  remove config:     $CONFIG" }
  if (Test-Path -LiteralPath $USERDATA) { Write-Host "  remove userData:   $USERDATA ($(Get-Size $USERDATA))" }
}
if (Test-Path -LiteralPath $INSTALLED_APP_LAUNCHERS) { Write-Host "  remove app launchers: $INSTALLED_APP_LAUNCHERS" }
foreach ($r in Get-Records 'shortcut') { Write-Host "  remove shortcut:   $($r[1])" }
foreach ($r in Get-Records 'path-entry') { if (-not ($r[1] -like '*\npm') -or $RemoveRuntimes) { Write-Host "  remove PATH entry: $($r[1])" } }
if ($otherProducts.Count -eq 0) { Write-Host "  remove skills:     Cortex-owned skills (Obsidian, MCP Creator) in $codexSkills and ~\.claude\skills" }
else { Write-Host "  keep skills:       Cortex-owned skills (still used by $($otherProducts -join ', '))" }
Write-Host '  kept:              provider CLIs, their sign-ins and transcripts (~\.claude, ~\.codex, ~\.gemini, ...)'

if (-not $DryRun -and -not $Yes) {
  Write-Host ''
  $answer = Read-Host 'Proceed with the uninstall? [y/N]'
  if ($answer -notmatch '^(y|yes)$') { Write-Host 'Cancelled. Nothing was changed.'; exit 0 }
}

# -- Stop the app and its own processes ----------------------------------------
# Match by executable path only: provider CLIs started by Cortex carry its paths
# in their arguments and must never be killed.
function Get-OwnedProcesses {
  @(Get-Process -ErrorAction SilentlyContinue | Where-Object {
    $path = $null; try { $path = $_.Path } catch {}
    $path -and ((Test-Under $path $INSTALL_DIR) -or (Test-Under $path $DATA_DIR))
  })
}
Step "Stopping $Product"
$owned = Get-OwnedProcesses
if ($owned.Count) {
  [void](Invoke-Change "close $($owned.Count) $Product process(es)" {
    $owned | ForEach-Object { try { $_.CloseMainWindow() | Out-Null } catch {} }
    for ($i = 0; $i -lt 20 -and (Get-OwnedProcesses).Count; $i++) { Start-Sleep -Milliseconds 500 }
    Get-OwnedProcesses | Stop-Process -Force -ErrorAction SilentlyContinue
    Start-Sleep -Milliseconds 500
  })
}
if (-not $DryRun) {
  $left = Get-OwnedProcesses
  if ($left.Count) { Warn "some $Product processes are still running: $(($left | ForEach-Object { $_.Id }) -join ' ')" } else { Ok "no $Product processes running" }
}

if ($dataPresent -and (Get-Command docker -ErrorAction SilentlyContinue)) {
  $stacks = @()
  try { $stacks = @(& docker compose ls --all --format json 2>$null | ConvertFrom-Json) } catch {}
  foreach ($stack in $stacks) {
    $name = [string]$stack.Name; $file = ([string]$stack.ConfigFiles -split ',')[0]
    if ($name -notmatch '^[a-z0-9][a-z0-9_-]*$' -or -not (Test-Under $file $DATA_DIR)) { continue }
    $dockerArgs = @('compose', '-p', $name, 'down'); if (-not $KeepData) { $dockerArgs += '--volumes' }
    if (Invoke-Change "docker $($dockerArgs -join ' ')" { & docker @dockerArgs 2>$null | Out-Null; if ($LASTEXITCODE -ne 0) { throw "exit $LASTEXITCODE" } }) { Ok "stopped Docker stack $name" }
  }
}

# -- Integrations outside the data dir -----------------------------------------
Step 'Removing integrations'
foreach ($r in Get-Records 'shortcut') {
  $lnk = $r[1]
  if ([IO.Path]::GetExtension($lnk) -ne '.lnk' -or -not (Test-Path -LiteralPath $lnk -PathType Leaf)) { continue }
  # Remove only shortcuts that still launch this app.
  $target = $null; try { $target = (New-Object -ComObject WScript.Shell).CreateShortcut($lnk).TargetPath } catch {}
  if ($target -and (Test-Under $target $INSTALL_DIR)) {
    if (Invoke-Change "remove $lnk" { Remove-Item -LiteralPath $lnk -Force }) { Ok "removed shortcut $lnk" }
  }
}
foreach ($r in Get-Records 'registry') {
  $key = $r[1]
  $allowed = ($key -eq "HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall\$Product") -or ($key -match '^HKCU:\\Software\\Classes\\AppUserModelId\\[A-Za-z0-9][A-Za-z0-9.-]{0,127}$')
  if (-not $allowed -or -not (Test-Path -LiteralPath $key)) { continue }
  if (Invoke-Change "remove registry key $key" { Remove-Item -LiteralPath $key -Recurse -Force }) { Ok "removed $key" }
}
# Start-at-login (Electron writes HKCU Run values pointing at the app exe).
$runKey = 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Run'
if (Test-Path -LiteralPath $runKey) {
  $run = Get-ItemProperty -LiteralPath $runKey
  foreach ($prop in $run.PSObject.Properties) {
    if ($prop.Name -like 'PS*') { continue }
    $exe = ([string]$prop.Value).Trim() -replace '^"([^"]+)".*$', '$1'
    $ours = $false; try { $ours = [bool]$exe -and (Test-Under $exe $INSTALL_DIR) } catch {}
    if ($ours) {
      $valueName = $prop.Name
      if (Invoke-Change "remove start-at-login entry $valueName" { Remove-ItemProperty -LiteralPath $runKey -Name $valueName -Force }) { Ok "removed start-at-login entry $valueName" }
    }
  }
}
# User PATH entries the installer added. %APPDATA%\npm holds the npm-installed
# provider CLIs, so it goes only with -RemoveRuntimes.
$pathEntries = @(Get-Records 'path-entry' | ForEach-Object { $_[1] } | Where-Object { $RemoveRuntimes -or -not ($_ -like '*\npm') })
if ($pathEntries.Count) {
  $userPath = [Environment]::GetEnvironmentVariable('Path', 'User')
  $kept = @(($userPath -split ';') | Where-Object { $entry = $_; $_ -and -not ($pathEntries | Where-Object { Test-SamePath $_ $entry }) })
  if ($kept.Count -ne @(($userPath -split ';') | Where-Object { $_ }).Count) {
    if (Invoke-Change "remove $($pathEntries -join ', ') from User PATH" { [Environment]::SetEnvironmentVariable('Path', ($kept -join ';'), 'User') }) { Ok 'removed installer PATH entries' }
  }
}
# Skill folders Cortex copies into provider skill roots carry an ownership
# marker (scripts/obsidian-skills/install.mjs, lib/mcp-creator-skill.ts).
if ($otherProducts.Count -eq 0) {
  $removed = 0
  foreach ($root in @($codexSkills, (Join-Path $env:USERPROFILE '.claude\skills'))) {
    if (-not (Test-Path -LiteralPath $root)) { continue }
    foreach ($skill in Get-ChildItem -LiteralPath $root -Directory -Force -ErrorAction SilentlyContinue) {
      if ($skill.LinkType) { continue }
      $owned = @('.cortex-obsidian-skills', '.cortex-mcp-creator') | Where-Object { Test-Path -LiteralPath (Join-Path $skill.FullName $_) -PathType Leaf }
      if (-not $owned) { continue }
      $skillPath = $skill.FullName
      if (Invoke-Change "remove $skillPath" { Remove-Item -LiteralPath $skillPath -Recurse -Force }) { $removed++ }
    }
  }
  Ok "removed $removed Cortex-owned skill folder(s)"
}

# -- App and data --------------------------------------------------------------
Step "Removing $Product"
if ((Test-Path -LiteralPath $INSTALLED_APP_LAUNCHERS) -and (Test-Under $INSTALLED_APP_LAUNCHERS (Join-Path $env:APPDATA 'Microsoft\Windows\Start Menu\Programs'))) {
  if (Invoke-Change "remove $INSTALLED_APP_LAUNCHERS" { Remove-Item -LiteralPath $INSTALLED_APP_LAUNCHERS -Recurse -Force }) { Ok "removed $INSTALLED_APP_LAUNCHERS" }
}
if ($appPresent) {
  if (Invoke-Change "remove $INSTALL_DIR" { Remove-Item -LiteralPath $INSTALL_DIR -Recurse -Force }) { Ok "removed $INSTALL_DIR" }
}
if ($KeepData) {
  if (Test-Path -LiteralPath $FOOTPRINT) { [void](Invoke-Change "remove $FOOTPRINT" { Remove-Item -LiteralPath $FOOTPRINT -Force }) }
  Ok "kept $DATA_DIR, $CONFIG and $USERDATA"
} else {
  foreach ($path in @($USERDATA, $CONFIG, $DATA_DIR)) {
    if (-not (Test-Path -LiteralPath $path)) { continue }
    if (Invoke-Change "remove $path" { Remove-Item -LiteralPath $path -Recurse -Force }) { Ok "removed $path" }
  }
}

# -- Runtimes ------------------------------------------------------------------
if ($RemoveRuntimes) {
  Step 'Removing downloaded runtimes'
  foreach ($r in Get-Records 'runtime') {
    $path = $r[2]
    $ownedPath = ($r[1] -eq 'bun' -and (Test-SamePath $path (Join-Path $env:USERPROFILE '.bun\bin\bun.exe'))) -or
                 ($r[1] -eq 'node' -and (Test-SamePath $path (Join-Path $env:LOCALAPPDATA 'Programs\cortex-node')))
    if (-not $ownedPath -or -not (Test-Path -LiteralPath $path)) { continue }
    if (Invoke-Change "remove $path" { Remove-Item -LiteralPath $path -Recurse -Force }) { Ok "removed $path" }
  }
}

# -- Summary -------------------------------------------------------------------
Step 'Done'
Ok "$Product uninstalled$(if ($DryRun) { ' (dry run - nothing was changed)' })"
Write-Host '  Left in place (shared with other tools):'
Write-Host '    - provider CLIs (claude, codex, agy, grok) and their data in ~\.claude, ~\.codex, ~\.gemini, ~\.grok'
if (-not $RemoveRuntimes) { foreach ($r in Get-Records 'runtime') { Write-Host "    - $($r[1]) at $($r[2]) (downloaded by the installer; -RemoveRuntimes removes it)" } }
foreach ($r in Get-Records 'winget') { Write-Host "    - $($r[1]) - winget uninstall --id $($r[1])" }
if (-not $Yes -and -not $DryRun) { Read-Host 'Press Enter to close' | Out-Null }

# Settings -> Uninstall runs a copy staged in %TEMP%\cortex-uninstall-*; remove that stage only.
if (-not $DryRun -and $PSScriptRoot -and (Split-Path -Leaf $PSScriptRoot) -like 'cortex-uninstall-*' -and
    (Test-SamePath (Split-Path -Parent $PSScriptRoot) ([IO.Path]::GetTempPath()))) {
  Remove-Item -LiteralPath $PSScriptRoot -Recurse -Force -ErrorAction SilentlyContinue
}
