# One-time setup for W3I on Windows. Installs the Node, Python, Whisper, and
# managed Pocket TTS dependencies the app and the WhatsApp bot need, writes the app
# config, and reports on the other prerequisites. Safe to re-run. Windows port
# of setup.command.

#Requires -Version 5.1
$ProgressPreference = 'SilentlyContinue'
try { [Console]::OutputEncoding = [System.Text.UTF8Encoding]::new() } catch {}
# Windows PowerShell 5.1 may default to TLS 1.0/1.1, while the fixed uv
# bootstrap endpoint requires TLS 1.2 or newer.
try { [Net.ServicePointManager]::SecurityProtocol = [Net.ServicePointManager]::SecurityProtocol -bor [Net.SecurityProtocolType]::Tls12 } catch {}
if (-not $env:PYTHONUTF8) { $env:PYTHONUTF8 = '1' }

function Ok   ($m) { Write-Host "  $([char]0x2713) $m" -ForegroundColor Green }
function Warn ($m) { Write-Host "  ! $m"               -ForegroundColor Yellow }
function Step ($m) { Write-Host ""; Write-Host "$([char]0x25B6) $m" -ForegroundColor White }

# Run from the script's own directory so bun install / .env land here.
Set-Location -Path $PSScriptRoot

$APP_DATA_DIR = if ($env:CORTEX_DATA_DIR) { [IO.Path]::GetFullPath($env:CORTEX_DATA_DIR) } else { Join-Path $env:USERPROFILE '.cortex-ai-sessions-w3i' }
$CONFIG_FILE = if ($env:CORTEX_INSTALL_CONFIG) { [IO.Path]::GetFullPath($env:CORTEX_INSTALL_CONFIG) } else { "$APP_DATA_DIR.env" }
$setupAppName = 'W3I'
$setupStateRoot = $APP_DATA_DIR
if ($env:CORTEX_INSTALL_PROFILE) {
  $setupProfile = Get-Content -LiteralPath $env:CORTEX_INSTALL_PROFILE -Raw | ConvertFrom-Json
  if ($setupProfile.id -notin @('cortex', 'w3i') -or $setupProfile.stateDirectoryName -notmatch '^\.[A-Za-z0-9-]+$') {
    throw 'Invalid installer product profile.'
  }
  $setupAppName = $setupProfile.productName
  $setupStateRoot = Join-Path $env:USERPROFILE $setupProfile.stateDirectoryName
}
Write-Host "$setupAppName - setup"

# Read one literal assignment from the app-owned env file without dot-sourcing
# credentials or treating any stored value as PowerShell.
function Get-CortexConfigValue {
  param([string]$Name)
  if (-not (Test-Path -LiteralPath $CONFIG_FILE -PathType Leaf)) { return $null }
  try {
    foreach ($line in Get-Content -LiteralPath $CONFIG_FILE -ErrorAction Stop) {
      $match = [regex]::Match([string]$line, '^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*?)\s*$')
      if (-not $match.Success -or $match.Groups[1].Value -ne $Name) { continue }
      $value = $match.Groups[2].Value.Trim()
      if ($value.Length -ge 2 -and (
        ($value.StartsWith('"') -and $value.EndsWith('"')) -or
        ($value.StartsWith("'") -and $value.EndsWith("'"))
      )) {
        $value = $value.Substring(1, $value.Length - 2)
      }
      return $value
    }
  } catch {}
  return $null
}

# -- Node dependencies -------------------------------------------------------
Step 'Node dependencies'
# Skip install when called from a package-manager lifecycle hook, otherwise
# install -> postinstall -> setup -> install loops forever.
# A bun/node that merely resolves on PATH can still be broken (other CPU,
# truncated, too old for the text bun.lock). install.ps1 hands over the ones it
# proved working; otherwise run each candidate before using it.
function Test-SetupBun {
  param([string]$Path)
  if (-not $Path -or -not (Test-Path -LiteralPath $Path -PathType Leaf)) { return $false }
  try {
    # Require output only a running Bun can print: if the file cannot start as a
    # process, PowerShell hands it to the shell instead and leaves a stale
    # $LASTEXITCODE behind.
    $out = & $Path -e "const v=Bun.version.split('.').map(Number);console.log(Math.sign(1002-(v[0]*1000+v[1]))===1?'cortex-runtime-old':'cortex-runtime-ok')" 2>$null
    return (@($out) -contains 'cortex-runtime-ok')
  } catch { return $false }
}
function Get-SetupNpm {
  param([string]$NodePath)
  foreach ($name in @('npm.cmd', 'npm.exe')) {
    $candidate = Join-Path (Split-Path -Parent $NodePath) $name
    if (Test-Path -LiteralPath $candidate -PathType Leaf) { return $candidate }
  }
  return $null
}
function Test-SetupNode {
  param([string]$Path)
  if (-not $Path -or -not (Test-Path -LiteralPath $Path -PathType Leaf)) { return $false }
  try {
    $out = & $Path -e "console.log(Math.sign(20-Number(process.versions.node.split('.')[0]))===1?'cortex-runtime-old':'cortex-runtime-ok')" 2>$null
    if (@($out) -notcontains 'cortex-runtime-ok') { return $false }
    $npm = Get-SetupNpm $Path
    if (-not $npm) { return $false }
    $npmVersion = & $npm --version 2>$null
    return ([string](@($npmVersion) | Select-Object -Last 1) -match '^\d+\.\d+')
  } catch { return $false }
}
$setupBun = $null
$bunCandidates = @($env:CORTEX_SETUP_BUN_BIN) + @(Get-Command bun -All -CommandType Application -ErrorAction SilentlyContinue | ForEach-Object { $_.Source }) + @(Join-Path $env:USERPROFILE '.bun\bin\bun.exe')
foreach ($candidate in $bunCandidates) { if (Test-SetupBun $candidate) { $setupBun = $candidate; break } }
$setupNode = $null
$nodeCandidates = @($env:CORTEX_SETUP_NODE_BIN) + @(Get-Command node -All -CommandType Application -ErrorAction SilentlyContinue | ForEach-Object { $_.Source }) + @(Join-Path $env:LOCALAPPDATA 'Programs\cortex-node\node.exe')
foreach ($candidate in $nodeCandidates) { if (Test-SetupNode $candidate) { $setupNode = $candidate; break } }

if ($env:SETUP_SKIP_INSTALL) {
  Ok 'skipping install (already running inside package manager lifecycle)'
} elseif ($setupBun) {
  Ok "bun: $setupBun"
  # install-support-runtime.mjs spawns the manager by name from PATH.
  $env:Path = "$(Split-Path -Parent $setupBun);$env:Path"
  if ((Test-Path -LiteralPath 'support-runtime.json') -and -not ((Test-Path -LiteralPath 'app') -and (Test-Path -LiteralPath 'next.config.mjs'))) {
    # The graphical installer embeds this setup script, while the support
    # archive may come from an older release. Keep application installation
    # independent of Puppeteer's optional Chrome-for-Testing download even in
    # that mixed-version case; the WhatsApp runtime provisions it on first use.
    $env:PUPPETEER_SKIP_DOWNLOAD = 'true'
    & $setupBun scripts/install-support-runtime.mjs bun
    if ($LASTEXITCODE -ne 0) { throw 'Support runtime installation failed' }
  } else {
    & $setupBun install; if ($LASTEXITCODE -eq 0) { Ok 'node_modules installed' } else { Warn 'bun install failed' }
  }
} elseif ($setupNode) {
  $setupNpm = Get-SetupNpm $setupNode
  Ok "npm: $setupNpm"
  $env:Path = "$(Split-Path -Parent $setupNode);$env:Path"
  if ((Test-Path -LiteralPath 'support-runtime.json') -and -not ((Test-Path -LiteralPath 'app') -and (Test-Path -LiteralPath 'next.config.mjs'))) {
    $env:PUPPETEER_SKIP_DOWNLOAD = 'true'
    & $setupNode scripts/install-support-runtime.mjs npm
    if ($LASTEXITCODE -ne 0) { throw 'Support runtime installation failed' }
  } else {
    & $setupNpm install; if ($LASTEXITCODE -eq 0) { Ok 'node_modules installed' } else { Warn 'npm install failed' }
  }
} else {
  Warn 'No working bun or npm found. Install Node.js (https://nodejs.org) or Bun (https://bun.sh).'
}

# -- Python libraries (claude.ai API) ----------------------------------------
# Cookie extraction uses the pure-JS bun extractor (no Python), but the Chat tab
# still talks to claude.ai through the Python helpers (claude_api.py et al.),
# which need Chrome TLS impersonation (tls-client / curl_cffi) to clear
# Cloudflare. So a real Python is required for the Chat tab to work.
Step 'Python libraries (cryptography, tls-client, curl_cffi)'

. (Join-Path $PSScriptRoot 'scripts\windows-python.ps1')

$pythonPackageProbe = @'
import importlib
import os
packages = ("cryptography", "tls_client", "curl_cffi")
if os.environ.get("CORTEX_INSTALL_LOCAL_VOICE") == "1":
    packages += ("whisper",)
for name in packages:
    try:
        importlib.import_module(name)
    except Exception as error:
        raise RuntimeError(f"{name}: {error}") from error
'@

function Test-CortexPythonPackages {
  param([Parameter(Mandatory = $true)][string]$Exe, [string[]]$Prefix = @())
  Invoke-CortexBoundedProcess -Exe $Exe -Arguments @($Prefix + @('-c', $pythonPackageProbe)) -TimeoutMs 120000
}

# Resolve a usable Python. Mirrors lib/paths.ts findPythonBin: prefer the
# launcher / PATH, skip the Microsoft Store stub, then scan well-known install
# dirs (winget + python.org don't always put python on PATH or register `py`).
$py = Resolve-CortexPython
# No real Python? Auto-install via winget. tls-client ships an x64 native DLL,
# but it loads fine on ARM64 too, so the default winget build is adequate.
if (-not $py -and (Get-Command winget -ErrorAction SilentlyContinue)) {
  Write-Host '  no Python found - installing Python 3.12 via winget...'
  & winget install --id Python.Python.3.12 -e --silent --scope user `
    --accept-source-agreements --accept-package-agreements 2>$null | Out-Null
  $py = Resolve-CortexPython
}

$pythonOk = $false
$pythonBinPath = $null
if ($py) {
  $pyExe = $py.Exe; $pyPre = $py.Pre
  Ok "python $($py.Version) $($py.Architecture): $pyExe"
  $pythonPackageCheck = Test-CortexPythonPackages -Exe $pyExe -Prefix $pyPre
  if ($pythonPackageCheck.Ok) {
    Ok 'required Python libraries already installed'
    $pythonOk = $true
  } else {
    Write-Host '  installing required Python libraries...'
    # typing_extensions is a hard dependency of tls-client on Windows.
    $packages = @('cryptography', 'tls-client', 'curl_cffi', 'typing_extensions')
    if ($env:CORTEX_INSTALL_LOCAL_VOICE -eq '1') { $packages += 'openai-whisper' }
    & $pyExe @pyPre -m pip install @packages
    $pythonPackageCheck = Test-CortexPythonPackages -Exe $pyExe -Prefix $pyPre
    if ($pythonPackageCheck.Ok) { Ok 'required Python libraries installed'; $pythonOk = $true }
    else {
      Warn "package verification failed: $($pythonPackageCheck.Reason)"
      Warn "Run: `"$pyExe`" -m pip install $($packages -join ' ')"
    }
  }
  # Pin the exact interpreter we just verified into the app's config (PYTHON_BIN),
  # so lib/paths.ts findPythonBin uses it directly instead of re-resolving python3
  # itself and possibly landing on a different, package-less interpreter. Resolve
  # the `py -3` launcher down to its literal executable - findPythonBin caches a
  # bare executable path, not a launcher + args pair.
  if ($pythonOk) {
    if ($pyPre.Count -eq 0) {
      $pythonBinPath = $pyExe
    } else {
      try { $pythonBinPath = (& $pyExe @pyPre -c 'import sys; print(sys.executable)' 2>$null).Trim() } catch {}
      if (-not $pythonBinPath -or -not (Test-Path $pythonBinPath)) { $pythonBinPath = $null }
    }
  }
} else {
  Warn 'Python not found and could not auto-install - the Chat tab (claude.ai) needs it. Install from https://python.org, then re-run setup.'
}

# -- Local Whisper runtime (ffmpeg) ------------------------------------------
if ($env:CORTEX_INSTALL_LOCAL_VOICE -eq '1') {
Step 'Local Whisper runtime'
if (Get-Command ffmpeg -ErrorAction SilentlyContinue) {
  Ok "ffmpeg: $((Get-Command ffmpeg).Source)"
} elseif (Get-Command winget -ErrorAction SilentlyContinue) {
  Write-Host '  installing ffmpeg via winget...'
  & winget install --id Gyan.FFmpeg -e --silent --accept-source-agreements --accept-package-agreements 2>$null | Out-Null
  if (Get-Command ffmpeg -ErrorAction SilentlyContinue) { Ok 'ffmpeg installed' }
  else { Warn 'ffmpeg install failed. Install it and add it to PATH; the local Whisper fallback needs it.' }
} else {
  Warn 'ffmpeg not found - local Whisper fallback needs it. Install from https://ffmpeg.org or via winget.'
}
}

$voiceTtsPythonPath = $null
# Pocket (the only local voice) is downloaded on demand by the app after one consent
# (plans/shared-voice-and-runtime-store). Provisioning it here, eagerly, is opt-in:
# CORTEX_INSTALL_EAGER_POCKET_TTS=1. Same single location either way.
if ($env:CORTEX_INSTALL_LOCAL_VOICE -eq '1' -and $env:CORTEX_INSTALL_EAGER_POCKET_TTS -eq '1') {
# -- Local Pocket TTS Jarvis runtime ------------------------------------------
# App updates re-run setup.ps1 through install.ps1. Keep Pocket's
# PyTorch/Transformers stack in a dedicated Python 3.12 venv and verify the
# clone-capable model and reusable Jarvis state bundled with Cortex. Normal app
# startup is offline.
Step 'Local Pocket Jarvis voice runtime'
$legacyKokoroHelper = Join-Path $PSScriptRoot 'scripts\tts_kokoro.py'
if (Test-Path -LiteralPath $legacyKokoroHelper -PathType Leaf) {
  try {
    Remove-Item -LiteralPath $legacyKokoroHelper -Force -ErrorAction Stop
    Ok 'removed retired Kokoro helper'
  } catch {
    Warn 'could not remove retired Kokoro helper'
  }
}
$voiceTtsRoot = Join-Path $setupStateRoot 'voice-tts'
$voiceTtsVenv = Join-Path $voiceTtsRoot '.venv'
$voiceTtsManagedPython = Join-Path $voiceTtsVenv 'Scripts\python.exe'
$voiceTtsExistingPython = if ($env:CORTEX_VOICE_TTS_PYTHON) {
  $env:CORTEX_VOICE_TTS_PYTHON
} else {
  Get-CortexConfigValue -Name 'CORTEX_VOICE_TTS_PYTHON'
}
$voiceTtsPythonPath = $null
$pocketTtsVersion = '2.1.0'
$voiceTtsRuntimeEnv = @{}
$voiceTtsBundledAssets = [Environment]::GetEnvironmentVariable('CORTEX_VOICE_TTS_BUNDLED_ASSET_DIR', 'Process')
if ([string]::IsNullOrWhiteSpace($voiceTtsBundledAssets)) {
  $voiceTtsBundledAssets = Join-Path $PSScriptRoot 'scripts\voice-assets'
}
$voiceTtsRuntimeEnv['CORTEX_VOICE_TTS_BUNDLED_ASSET_DIR'] = $voiceTtsBundledAssets

function Test-PocketPythonCompatible {
  param([string]$Exe, [string[]]$Pre = @())
  if ([string]::IsNullOrWhiteSpace($Exe)) { return $false }
  $qualified = Test-CortexPythonCandidate -Candidate @{ Exe = $Exe; Pre = @($Pre); Label = $Exe } -TimeoutMs 10000
  return [bool]$qualified.Ok
}

function Test-PocketPackages {
  param([string]$Exe)
  if (-not (Test-PocketPythonCompatible -Exe $Exe)) { return $false }
  try {
    # Windows PowerShell 5.1 removes unescaped quotes in direct native -c
    # arguments. Use the shared argument encoder for this package probe too.
    $probe = 'import importlib.metadata, importlib.util, sys; sys.exit(0 if importlib.util.find_spec("pocket_tts") and importlib.metadata.version("pocket-tts") == sys.argv[1] else 1)'
    $result = Invoke-CortexBoundedProcess -Exe $Exe -Arguments @('-c', $probe, $pocketTtsVersion) -TimeoutMs 10000
    return [bool]$result.Ok
  } catch { return $false }
}

function Test-PocketRuntime {
  param([string]$Exe)
  if (-not (Test-PocketPackages -Exe $Exe)) { return $false }
  $previousEnvironment = @{}
  try {
    foreach ($entry in $voiceTtsRuntimeEnv.GetEnumerator()) {
      $previousEnvironment[$entry.Key] = [Environment]::GetEnvironmentVariable($entry.Key, 'Process')
      [Environment]::SetEnvironmentVariable($entry.Key, $entry.Value, 'Process')
    }
    Write-Host '  verifying the Pocket release model + Jarvis voice clone (offline)...'
    & $Exe (Join-Path $PSScriptRoot 'scripts\tts_pocket.py') --prepare --check
    return ($LASTEXITCODE -eq 0)
  } catch {
    return $false
  } finally {
    foreach ($entry in $previousEnvironment.GetEnumerator()) {
      [Environment]::SetEnvironmentVariable($entry.Key, $entry.Value, 'Process')
    }
  }
}

if ($env:SETUP_SKIP_INSTALL -or $env:CI) {
  if (Test-PocketPackages -Exe $voiceTtsExistingPython) {
    $voiceTtsPythonPath = $voiceTtsExistingPython
    Ok 'retained existing Pocket runtime (model/clone check skipped)'
  } elseif (Test-PocketPackages -Exe $voiceTtsManagedPython) {
    $voiceTtsPythonPath = $voiceTtsManagedPython
    Ok 'retained managed Pocket runtime (model/clone check skipped)'
  } else {
    Warn 'skipping Pocket provisioning during package-manager/CI setup'
  }
} elseif (Test-PocketRuntime -Exe $voiceTtsExistingPython) {
  $voiceTtsPythonPath = $voiceTtsExistingPython
  Ok "Pocket Jarvis runtime already available -> $voiceTtsExistingPython"
} elseif (Test-PocketRuntime -Exe $voiceTtsManagedPython) {
  $voiceTtsPythonPath = $voiceTtsManagedPython
  Ok 'managed Pocket Jarvis runtime already provisioned'
} else {
  New-Item -ItemType Directory -Force -Path $voiceTtsRoot | Out-Null
  $voiceBaseExe = $null
  $voiceBasePre = @()

  $voiceCandidates = @()
  if ($voiceTtsExistingPython) {
    $voiceCandidates += @{ Exe = $voiceTtsExistingPython; Pre = @() }
  }
  if ($py) { $voiceCandidates += @{ Exe = $py.Exe; Pre = @($py.Pre) } }

  foreach ($candidate in $voiceCandidates) {
    if (Test-PocketPythonCompatible -Exe $candidate.Exe -Pre $candidate.Pre) {
      $voiceBaseExe = $candidate.Exe
      $voiceBasePre = $candidate.Pre
      break
    }
  }

  if (-not $voiceBaseExe -and (Get-Command winget -ErrorAction SilentlyContinue)) {
    Write-Host '  installing a compatible Python 3.12 via winget...'
    & winget install --id Python.Python.3.12 -e --silent --scope user `
      --accept-source-agreements --accept-package-agreements 2>$null | Out-Null
    $py = Resolve-CortexPython
    if ($py) {
      $voiceBaseExe = $py.Exe
      $voiceBasePre = @($py.Pre)
    }
  }

  $voiceUv = Get-Command uv -ErrorAction SilentlyContinue | Select-Object -First 1
  if (-not $voiceBaseExe -and -not $voiceUv) {
    Write-Host '  installing uv to provision an isolated Python 3.12 runtime...'
    $uvInstaller = Join-Path ([System.IO.Path]::GetTempPath()) ("cortex-uv-" + [Guid]::NewGuid().ToString('N') + '.ps1')
    try {
      Invoke-WebRequest -Uri 'https://astral.sh/uv/install.ps1' -OutFile $uvInstaller
      & powershell -NoProfile -File $uvInstaller
    } catch {
      Warn "uv installation failed: $($_.Exception.Message)"
    } finally {
      Remove-Item -LiteralPath $uvInstaller -Force -ErrorAction SilentlyContinue
    }
    foreach ($candidatePath in @(
      (Join-Path $env:USERPROFILE '.local\bin\uv.exe'),
      (Join-Path $env:USERPROFILE '.cargo\bin\uv.exe')
    )) {
      if (Test-Path -LiteralPath $candidatePath -PathType Leaf) {
        $voiceUv = Get-Item -LiteralPath $candidatePath
        break
      }
    }
  }

  $voiceVenvCreated = $false
  if ($voiceBaseExe) {
    Write-Host "  creating managed Pocket TTS venv with $voiceBaseExe..."
    & $voiceBaseExe @voiceBasePre -m venv --clear $voiceTtsVenv
    $voiceVenvCreated = ($LASTEXITCODE -eq 0)
    if (-not $voiceVenvCreated) { Warn 'could not create the Pocket TTS venv' }
  } elseif ($voiceUv) {
    $voiceUvPath = if ($voiceUv.Path) { $voiceUv.Path } elseif ($voiceUv.Source) { $voiceUv.Source } else { $voiceUv.FullName }
    Write-Host '  downloading managed Python 3.12 for Pocket TTS...'
    & $voiceUvPath python install 3.12
    if ($LASTEXITCODE -eq 0) {
      & $voiceUvPath venv --clear --python 3.12 $voiceTtsVenv
      $voiceVenvCreated = ($LASTEXITCODE -eq 0)
    }
    if (-not $voiceVenvCreated) { Warn 'could not provision the managed Python 3.12 runtime' }
  } else {
    Warn 'no compatible Python 3.10-3.12 runtime is available for Pocket TTS'
  }

  if ($voiceVenvCreated -and (Test-Path -LiteralPath $voiceTtsManagedPython -PathType Leaf)) {
    Write-Host "  installing pocket-tts $pocketTtsVersion (first install downloads PyTorch)..."
    if ($voiceUv) {
      $voiceUvPath = if ($voiceUv.Path) { $voiceUv.Path } elseif ($voiceUv.Source) { $voiceUv.Source } else { $voiceUv.FullName }
      & $voiceUvPath pip install --python $voiceTtsManagedPython --upgrade "pocket-tts==$pocketTtsVersion"
    } else {
      & $voiceTtsManagedPython -m pip install --upgrade pip
      if ($LASTEXITCODE -eq 0) {
        & $voiceTtsManagedPython -m pip install --upgrade "pocket-tts==$pocketTtsVersion"
      }
    }
    if (Test-PocketRuntime -Exe $voiceTtsManagedPython) {
      $voiceTtsPythonPath = $voiceTtsManagedPython
      Ok "Pocket Jarvis voice installed -> $voiceTtsManagedPython"
    } else {
      Warn 'Pocket release model/Jarvis clone verification failed; rerun the latest W3I update'
    }
  }
}

}

# -- Computer-control PyAutoGUI backend (optional) ---------------------------
# The native nut.js backend is the default. This venv is a best-effort fallback
# for apps where PyAutoGUI behaves better, and mirrors setup.command on macOS.
Step 'Computer-control PyAutoGUI backend - optional'
$mcpDir = Join-Path (Get-Location).Path 'scripts\computer-mcp'
if (-not (Test-Path (Join-Path $mcpDir 'server.mjs'))) {
  Ok 'computer-mcp not present - skipping PyAutoGUI backend'
} else {
  $venvPy = Join-Path $mcpDir '.venv\Scripts\python.exe'
  $venvDir = Join-Path $mcpDir '.venv'
  $baseExe = $pythonBinPath
  $basePre = @()
  if (-not $baseExe -and $py) {
    $baseExe = $py.Exe
    $basePre = $py.Pre
  }

  if (-not (Test-Path $venvPy) -and $baseExe) {
    Write-Host "  creating venv ($baseExe)..."
    try { & $baseExe @basePre -m venv $venvDir 2>$null | Out-Null } catch {}
  }

  if (Test-Path $venvPy) {
    & $venvPy -c 'import pyautogui, PIL' 2>$null
    if ($LASTEXITCODE -eq 0) {
      Ok 'PyAutoGUI venv already provisioned'
    } else {
      Write-Host '  installing pyautogui + pillow...'
      & $venvPy -m pip install --quiet --upgrade pip 2>$null | Out-Null
      & $venvPy -m pip install --quiet pyautogui pillow 2>$null | Out-Null
      & $venvPy -c 'import pyautogui, PIL' 2>$null
      if ($LASTEXITCODE -eq 0) { Ok 'PyAutoGUI backend installed' }
      else { Warn "pyautogui install failed - nut.js backend still works. Run: `"$venvPy`" -m pip install pyautogui pillow" }
    }
  } else {
    Warn 'python not found - PyAutoGUI backend unavailable (nut.js still works).'
  }
}

# -- App config (<CORTEX_DATA_DIR>.env) --------------------------------------
# Record where this project lives so the packaged app can find start-bot and
# share settings.json/sessions.json with the bot, plus the Cortex Reflex socket
# config the subscriber uses. Shared (not per-user) values; overridable via env.
Step 'App config'
$PROJECT_DIR    = (Get-Location).Path
$SOCKET_URL     = if ($env:SOCKET_SERVER_URL) { $env:SOCKET_SERVER_URL } else { 'http://178.104.88.27:4000' }
$SOCKET_SECRET  = if ($env:SOCKET_SHARED_SECRET) { $env:SOCKET_SHARED_SECRET } else { 'p244SCooJYNXbJ0B/esYIQQYyoKy+1fRxagSrPrYWpc=' }

# Preserve user-owned CLI paths and voice settings. Explicit local voice repair
# replaces its selected Python path; routine setup preserves the old path.
$preservedAppSettingPattern = 'PYTHON_BIN|CLAUDE_BIN|CODEX_BIN|AGY_BIN|GROK_BIN|GROK_HOME|KIMI_BIN|KIMI_SHARE_DIR|UV_BIN|CORTEX_OPENAI_API_KEY|OPENAI_API_KEY|CORTEX_ELEVENLABS_API_KEY|ELEVENLABS_API_KEY|CORTEX_VOICE_TTS_PROVIDER|CORTEX_VOICE_TTS_PYTHON|CORTEX_VOICE_TTS_DEVICE|CORTEX_VOICE_TTS_MODEL|CORTEX_VOICE_TTS_VOICE|CORTEX_ELEVENLABS_VOICE_ID|CORTEX_ELEVENLABS_MODEL|CORTEX_VOICE_TTS_LOCAL_VOICE|CORTEX_VOICE_TTS_POCKET_CACHE|CORTEX_VOICE_DUPLEX|CORTEX_VOICE_TTS_CAPABILITY_READY_WAIT_MS|CORTEX_VOICE_TTS_LOCAL_READY_GRACE_MS|CORTEX_VOICE_TTS_DAEMON_READY_TIMEOUT_MS|CORTEX_VOICE_TTS_LOCAL_RESPONSE_TIMEOUT_MS'
$preservedAppSettingLines = @()
if (Test-Path -LiteralPath $CONFIG_FILE -PathType Leaf) {
  try {
    foreach ($line in Get-Content -LiteralPath $CONFIG_FILE -ErrorAction Stop) {
      if (([string]$line) -match "^\s*($preservedAppSettingPattern)\s*=") {
        if ($Matches[1] -eq 'PYTHON_BIN' -and $pythonBinPath) { continue }
        if ($Matches[1] -eq 'CORTEX_VOICE_TTS_PYTHON' -and $voiceTtsPythonPath) { continue }
        $preservedAppSettingLines += $line.Trim()
      }
    }
  } catch { Warn "could not preserve app settings from $CONFIG_FILE" }
}

# NOTE: PowerShell variable names are case-insensitive. Use $configContent (not
# $config) to avoid colliding with $CONFIG_FILE set above.
$configLines = @(
  "CORTEX_PROJECT_DIR=`"$PROJECT_DIR`"",
  "SOCKET_SERVER_URL=`"$SOCKET_URL`"",
  "SOCKET_SHARED_SECRET=`"$SOCKET_SECRET`""
)
if ($pythonBinPath) { $configLines += "PYTHON_BIN=`"$pythonBinPath`"" }
if ($voiceTtsPythonPath) { $configLines += "CORTEX_VOICE_TTS_PYTHON=`"$voiceTtsPythonPath`"" }
if ($preservedAppSettingLines.Count -gt 0) { $configLines += $preservedAppSettingLines }
$configContent = $configLines -join "`r`n"

# package.json sets SETUP_SKIP_INSTALL for postinstall, including local
# release builds without CI or Builder flags. Only explicit setup may
# bind the packaged app to a directory or replace the checkout's .env.
if ($env:SETUP_SKIP_INSTALL -or $env:CI -or $env:CORTEX_BUILDER_RELEASE -eq '1') {
  Ok 'skipped config files during dependency installation or build'
} else {
  try { Set-Content -Path $CONFIG_FILE -Value $configContent -Encoding UTF8 -NoNewline; Ok "wrote $CONFIG_FILE -> $PROJECT_DIR" }
  catch { Warn "could not write $CONFIG_FILE" }
  try { Set-Content -Path (Join-Path $PROJECT_DIR '.env') -Value $configContent -Encoding UTF8 -NoNewline; Ok 'wrote .env' } catch {}
}

# -- Other prerequisites (report only) ---------------------------------------
Step 'Other prerequisites'
$claudeDesktop = @(
  "$env:LOCALAPPDATA\AnthropicClaude\Claude.exe",
  "$env:LOCALAPPDATA\Programs\Claude\Claude.exe",
  "$env:PROGRAMFILES\Claude\Claude.exe",
  "${env:PROGRAMFILES(X86)}\Claude\Claude.exe",
  "$env:APPDATA\Claude\Claude.exe"
)
$claudeCookieDb = "$env:APPDATA\Claude\Network\Cookies"
if ($claudeDesktop | Where-Object { Test-Path $_ }) { Ok 'Claude Desktop installed' }
elseif (Test-Path $claudeCookieDb) { Ok 'Claude Desktop cookie store found' }
else { Warn 'Claude Desktop not found - needed to read your claude.ai session.' }
if (Get-Command claude -ErrorAction SilentlyContinue) { Ok "Claude CLI: $((Get-Command claude).Source)" }
else {
  Warn 'Claude CLI not on PATH - setup does not mutate provider CLIs.'
  Warn 'Run the Cortex installer or use About -> CLI updates to install it.'
}
if (Get-Command codex -ErrorAction SilentlyContinue) { Ok "Codex CLI: $((Get-Command codex).Source)" }
else {
  Warn 'Codex CLI not on PATH - setup does not mutate provider CLIs.'
  Warn 'Run the Cortex installer or use About -> CLI updates to install it.'
}

Write-Host ""
if (-not $pythonOk) {
  Write-Host '----------------------------------------------------------'
  Warn 'claude.ai cookie/session loading will NOT work until this is fixed:'
  Warn "  $(if ($py) { $py.Exe } else { 'python' }) is missing cryptography/tls-client/curl_cffi/whisper."
  Warn '  Fix it, then re-run this script (or install.ps1) to pick it up.'
  Write-Host '----------------------------------------------------------'
}
Write-Host 'Setup complete. Open the app, then run start-bot.cmd for WhatsApp auto-reply.'
