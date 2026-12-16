import { spawn } from 'child_process';
import { randomUUID } from 'crypto';
import fs from 'fs';
import os from 'os';
import path from 'path';

type WindowsUpdateLaunch = {
  installUrl: string;
  pinned?: import('./w3i-release').W3iRelease | null;
  repairLocalVoice: boolean;
  releaseTag: string;
  publicRepo: string;
  dataDir: string;
  logPath: string;
  startMarker: string;
  doneMarker: string;
};

function psQuote(value: string): string {
  return `'${value.replace(/'/g, "''")}'`;
}

/** Windows-only, file-backed worker: it must outlive the app being replaced. */
export function launchWindowsUpdate(config: WindowsUpdateLaunch): ReturnType<typeof spawn> {
  const identity = randomUUID();
  const base = path.join(os.tmpdir(), `cortex-update-${identity}`);
  const wrapperFile = `${base}.ps1`;
  const installerFile = `${base}-installer.ps1`;
  const stdoutFile = `${base}.stdout`;
  const stderrFile = `${base}.stderr`;
  const metadataUrl = `https://api.github.com/repos/${config.publicRepo}/releases/tags/${encodeURIComponent(config.releaseTag)}`;
  const wrapper = [
    "$ErrorActionPreference = 'Stop'",
    "$env:PSModulePath = [IO.Path]::Combine($PSHOME, 'Modules') + ';' + $env:PSModulePath",
    '[Console]::OutputEncoding = [System.Text.UTF8Encoding]::new()',
    `$logPath = ${psQuote(config.logPath)}`,
    '$logLimit = 8MB',
    'function Write-UpdateLine([string]$line, [bool]$terminal = $false) {',
    '  $line = [regex]::Replace($line, ([char]27 + "\\[[0-9;]*[A-Za-z]"), "")',
    '  for ($attempt = 0; $attempt -lt 10; $attempt++) {',
    '    try {',
    '      $stream = [IO.File]::Open($logPath, [IO.FileMode]::Append, [IO.FileAccess]::Write, [IO.FileShare]::ReadWrite)',
    '      try {',
    '        if ($stream.Length -lt $logLimit -or $terminal) {',
    '          $bytes = [Text.Encoding]::UTF8.GetBytes($line + "`r`n")',
    '          $stream.Write($bytes, 0, $bytes.Length)',
    '        }',
    '      } finally { $stream.Dispose() }',
    '      return',
    '    } catch [IO.IOException] { if ($attempt -eq 9) { throw }; Start-Sleep -Milliseconds 50 }',
    '  }',
    '}',
    'function Read-UpdateOutput([string]$file, [ref]$offset, [ref]$pending) {',
    '  if (-not (Test-Path -LiteralPath $file)) { return }',
    '  $stream = [IO.File]::Open($file, [IO.FileMode]::Open, [IO.FileAccess]::Read, [IO.FileShare]::ReadWrite)',
    '  try {',
    '    if ($stream.Length -le $offset.Value) { return }',
    '    $stream.Position = $offset.Value',
    '    $reader = [IO.StreamReader]::new($stream, [Text.Encoding]::UTF8)',
    '    $text = [string]$pending.Value + $reader.ReadToEnd()',
    '    $offset.Value = $stream.Position',
    '    $lines = [regex]::Split($text, "`r?`n")',
    '    $pending.Value = $lines[-1]',
    '    for ($index = 0; $index -lt $lines.Length - 1; $index++) { Write-UpdateLine $lines[$index] }',
    '  } finally { $stream.Dispose() }',
    '}',
    `Write-UpdateLine ${psQuote(config.startMarker)}`,
    '$rc = 1',
    'try {',
    "  $env:CORTEX_IN_APP_UPDATE = '1'",
    `  $env:CORTEX_INSTALL_LOCAL_VOICE = '${config.repairLocalVoice ? 1 : 0}'`,
    `  $env:CORTEX_PUBLIC_REPO = ${psQuote(config.publicRepo)}`,
    `  $env:CORTEX_DATA_DIR = ${psQuote(config.dataDir)}`,
    `  $env:CORTEX_VERSION = ${psQuote(config.releaseTag)}`,
    '  $env:CORTEX_TOKEN = $null',
    '  $env:CORTEX_LOCAL_DIR = $null',
    '  $env:CORTEX_INSTALL_PROFILE = $null',
    '  $env:CORTEX_INSTALL_SETUP = $null',
    '  $env:CORTEX_INSTALL_CONFIG = $null',
    '  $env:CORTEX_SOURCE_REPO = $null',
    ...(config.pinned ? [
      "  Write-UpdateLine 'Preparing update assets'",
      "  $env:GH_PROMPT_DISABLED = '1'",
      '  $env:CORTEX_SOURCE_REPO = $env:CORTEX_PUBLIC_REPO',
      "  $assets = @(@{ digest = " + psQuote('sha256:' + config.pinned.digest) + "; size = " + config.pinned.size + " })",
      "  & gh.exe release download $env:CORTEX_VERSION --repo " + psQuote('github.com/' + config.publicRepo) + " -p install.ps1 -O " + psQuote(installerFile),
      "  if ($LASTEXITCODE -ne 0) { throw 'Check GitHub CLI login and W3I repository access.' }",
    ] : [
      '  $env:GH_TOKEN = $null',
      '  $env:GITHUB_TOKEN = $null',
      "  Write-UpdateLine 'Preparing update assets'",
      `  $release = Invoke-RestMethod -Uri ${psQuote(metadataUrl)} -Headers @{'User-Agent'='Cortex-updater'} -TimeoutSec 60`,
      "  $assets = @($release.assets | Where-Object { $_.name -eq 'install.ps1' })",
      "  if ($assets.Count -ne 1 -or $assets[0].digest -notmatch '^sha256:[a-f0-9]{64}$') { throw 'The release installer has no verified digest.' }",
      `  Invoke-WebRequest -Uri ${psQuote(config.installUrl)} -OutFile ${psQuote(installerFile)} -UseBasicParsing -TimeoutSec 60`,
    ]),
    '  $sha = [Security.Cryptography.SHA256]::Create()',
    `  try { $actual = [BitConverter]::ToString($sha.ComputeHash([IO.File]::ReadAllBytes(${psQuote(installerFile)}))).Replace('-', '').ToLowerInvariant() } finally { $sha.Dispose() }`,
    `  if ($actual -ne $assets[0].digest.Substring(7) -or (Get-Item -LiteralPath ${psQuote(installerFile)}).Length -ne $assets[0].size) { throw 'The release installer checksum did not match.' }`,
    `  $p = Start-Process -FilePath 'powershell.exe' -ArgumentList @('-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'RemoteSigned', '-File', ${psQuote(`"${installerFile}"`)}) -RedirectStandardOutput ${psQuote(stdoutFile)} -RedirectStandardError ${psQuote(stderrFile)} -PassThru -WindowStyle Hidden`,
    '  $null = $p.Handle',
    '  $outOffset = 0L; $errOffset = 0L; $outPending = ""; $errPending = ""',
    '  $heartbeat = [Diagnostics.Stopwatch]::StartNew()',
    '  while (-not $p.HasExited) {',
    `    Read-UpdateOutput ${psQuote(stdoutFile)} ([ref]$outOffset) ([ref]$outPending)`,
    `    Read-UpdateOutput ${psQuote(stderrFile)} ([ref]$errOffset) ([ref]$errPending)`,
    '    if ($heartbeat.Elapsed.TotalSeconds -ge 20) { Write-UpdateLine "__CORTEX_UPDATE_HEARTBEAT__"; $heartbeat.Restart() }',
    '    Start-Sleep -Milliseconds 250',
    '    $p.Refresh()',
    '  }',
    '  $p.WaitForExit()',
    '  $rc = if ($null -ne $p.ExitCode) { $p.ExitCode } else { 1 }',
    `  Read-UpdateOutput ${psQuote(stdoutFile)} ([ref]$outOffset) ([ref]$outPending)`,
    `  Read-UpdateOutput ${psQuote(stderrFile)} ([ref]$errOffset) ([ref]$errPending)`,
    '  if ($outPending) { Write-UpdateLine $outPending }; if ($errPending) { Write-UpdateLine $errPending }',
    '} catch {',
    '  Write-UpdateLine ($_.Exception.Message)',
    '} finally {',
    ...[installerFile, stdoutFile, stderrFile, wrapperFile].map((file) =>
      `  Remove-Item -LiteralPath ${psQuote(file)} -Force -ErrorAction SilentlyContinue`),
    '}',
    `Write-UpdateLine "${config.doneMarker} rc=$rc" $true`,
  ].join('\n');
  fs.writeFileSync(wrapperFile, wrapper, { flag: 'wx', mode: 0o600 });
  // A native hidden console is needed: Node's DETACHED_PROCESS flag makes
  // Windows PowerShell exit without executing on affected Windows hosts.
  const bootstrap = [
    "$ErrorActionPreference = 'Stop'",
    "$env:PSModulePath = [IO.Path]::Combine($PSHOME, 'Modules') + ';' + $env:PSModulePath",
    `$p = Start-Process -FilePath 'powershell.exe' -ArgumentList @('-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'RemoteSigned', '-File', ${psQuote(`"${wrapperFile}"`)}) -Wait -PassThru -WindowStyle Hidden`,
    'exit $p.ExitCode',
  ].join('\n');
  return spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-WindowStyle', 'Hidden', '-Command', bootstrap], {
    cwd: config.dataDir, detached: false, stdio: 'ignore', windowsHide: true,
  });
}
