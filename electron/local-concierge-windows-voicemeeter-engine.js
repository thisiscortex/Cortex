'use strict';

// The Windows development audio substitute is a fixed VoiceMeeter Banana
// configuration. This module owns only the engine lifecycle and the two
// virtual-strip bus assignments; it never accepts a mixer parameter, DLL path,
// process name, or arbitrary Voicemeeter script from a renderer/provider.

const { execFile: execFileDefault } = require('node:child_process');

const WINDOWS_VOICEMEETER_ENGINE_PROFILE = 'voicemeeter-banana-development-v1';
const WINDOWS_VOICEMEETER_ENGINE_DLL_CANDIDATES = Object.freeze([
  'C:\\Program Files (x86)\\VB\\Voicemeeter\\VoicemeeterRemote64.dll',
  'C:\\Program Files\\VB\\Voicemeeter\\VoicemeeterRemote64.dll',
]);
const WINDOWS_VOICEMEETER_ENGINE_SCHEMA_VERSION = 1;
const MAX_OUTPUT_BYTES = 16 * 1024;

// The C# shim is compiled inside the fixed PowerShell process. The API uses
// stdcall exports and ANSI parameter names. GetParameterFloat readback is
// intentionally part of setup: a successful Set call alone is not evidence
// that the Banana engine accepted the desired bus state.
const WINDOWS_VOICEMEETER_ENGINE_SCRIPT = String.raw`
$ErrorActionPreference = 'Stop'

Add-Type @'
using System;
using System.Runtime.InteropServices;

public static class CortexVoiceMeeterRemote {
  [DllImport("kernel32.dll", CharSet=CharSet.Unicode, SetLastError=true)]
  private static extern IntPtr LoadLibrary(string path);
  [DllImport("kernel32.dll", SetLastError=true)]
  private static extern IntPtr GetProcAddress(IntPtr module, string name);
  [UnmanagedFunctionPointer(CallingConvention.StdCall)] private delegate int Fn0();
  [UnmanagedFunctionPointer(CallingConvention.StdCall)] private delegate int FnRun(int type);
  [UnmanagedFunctionPointer(CallingConvention.StdCall)] private delegate int FnSetFloat(IntPtr name, float value);
  [UnmanagedFunctionPointer(CallingConvention.StdCall)] private delegate int FnGetFloat(IntPtr name, out float value);
  [UnmanagedFunctionPointer(CallingConvention.StdCall)] private delegate int FnDirty();

  private static T Bind<T>(IntPtr module, string name) where T : class {
    var address = GetProcAddress(module, name);
    if (address == IntPtr.Zero) throw new InvalidOperationException("missing_export");
    return Marshal.GetDelegateForFunctionPointer(address, typeof(T)) as T;
  }

  private static IntPtr Text(string value) { return Marshal.StringToHGlobalAnsi(value); }

  public static object Setup(string[] paths) {
    IntPtr module = IntPtr.Zero;
    foreach (var path in paths) {
      module = LoadLibrary(path);
      if (module != IntPtr.Zero) break;
    }
    if (module == IntPtr.Zero) return new object[] { false, "dll_missing" };

    var login = Bind<Fn0>(module, "VBVMR_Login");
    var run = Bind<FnRun>(module, "VBVMR_RunVoicemeeter");
    var logout = Bind<Fn0>(module, "VBVMR_Logout");
    var setFloat = Bind<FnSetFloat>(module, "VBVMR_SetParameterFloat");
    var getFloat = Bind<FnGetFloat>(module, "VBVMR_GetParameterFloat");
    var dirty = Bind<FnDirty>(module, "VBVMR_IsParametersDirty");
    var loginStatus = login();
    var started = false;
    if (loginStatus == 1) {
      var runStatus = run(2); // VoiceMeeter Banana
      if (runStatus != 0) return new object[] { false, "engine_start_failed", runStatus };
      started = true;
      System.Threading.Thread.Sleep(1500);
      loginStatus = login();
    }
    if (loginStatus != 0) return new object[] { false, "engine_login_failed", loginStatus };

    // The Remote API exposes the parameter cache through a dirty-state
    // handshake. A first IsParametersDirty call can report the connection
    // update one tick after login (including when the first call returned 0),
    // so do not program or read back the buses until two consecutive clean
    // polls have completed. Without this, the first virtual-strip readback
    // can observe stale state and reject a valid assignment.
    var synchronizationStatus = dirty();
    var consecutiveCleanReads = 0;
    for (var attempt = 0; attempt < 20 && consecutiveCleanReads < 2; attempt++) {
      if (synchronizationStatus < 0) {
        logout(); return new object[] { false, "engine_probe_failed", synchronizationStatus };
      }
      System.Threading.Thread.Sleep(100);
      synchronizationStatus = dirty();
      if (synchronizationStatus == 0) consecutiveCleanReads++;
      else consecutiveCleanReads = 0;
    }
    if (synchronizationStatus < 0 || consecutiveCleanReads < 2) {
      logout(); return new object[] { false, "engine_probe_failed", synchronizationStatus };
    }

    var values = new System.Collections.Generic.Dictionary<string, object>();
    var assignments = new[] {
      new object[] { "Strip[3].B1", 1.0f },
      new object[] { "Strip[3].B2", 0.0f },
      new object[] { "Strip[4].B1", 0.0f },
      new object[] { "Strip[4].B2", 1.0f },
    };
    foreach (var assignment in assignments) {
      var name = (string)assignment[0];
      var expected = (float)assignment[1];
      var pointer = Text(name);
      try {
        var status = setFloat(pointer, expected);
        if (status != 0) { logout(); return new object[] { false, "bus_assignment_failed", status }; }
        float actual;
        status = getFloat(pointer, out actual);
        if (status != 0 || Math.Abs(actual - expected) > 0.001f) {
          logout(); return new object[] { false, "bus_readback_failed", status, actual };
        }
        values[name] = Math.Round(actual, 3);
      } finally { Marshal.FreeHGlobal(pointer); }
    }
    var dirtyStatus = dirty();
    return new object[] { true, started, values, dirtyStatus };
  }
}
'@

$paths = @(
  'C:\Program Files (x86)\VB\Voicemeeter\VoicemeeterRemote64.dll',
  'C:\Program Files\VB\Voicemeeter\VoicemeeterRemote64.dll'
)
$before = @(Get-Process -Name 'voicemeeterpro','voicemeeterpro_x64' -ErrorAction SilentlyContinue | ForEach-Object { $_.Id })
$raw = [CortexVoiceMeeterRemote]::Setup($paths)
if ($raw[0] -ne $true) { @{ ok = $false; code = [string]$raw[1] } | ConvertTo-Json -Compress; exit 0 }
$after = @(Get-Process -Name 'voicemeeterpro','voicemeeterpro_x64' -ErrorAction SilentlyContinue)
$new = $after | Where-Object { $before -notcontains $_.Id } | Select-Object -First 1
@{
  ok = $true
  profile = 'voicemeeter-banana-development-v1'
  started = [bool]$raw[1]
  startedPid = if ($null -eq $new) { $null } else { [int]$new.Id }
  readback = $raw[2]
  dirty = [int]$raw[3]
} | ConvertTo-Json -Compress -Depth 5
`;

const WINDOWS_VOICEMEETER_DISPOSE_SCRIPT = String.raw`
$ErrorActionPreference = 'Stop'
$pidValue = $env:CORTEX_VOICEMEETER_STARTED_PID
if ($pidValue -notmatch '^[0-9]+$') { @{ ok = $true; stopped = $false } | ConvertTo-Json -Compress; exit 0 }
$process = Get-Process -Id ([int]$pidValue) -ErrorAction SilentlyContinue
if ($null -eq $process) { @{ ok = $true; stopped = $false } | ConvertTo-Json -Compress; exit 0 }
try { Stop-Process -Id $process.Id -ErrorAction Stop; @{ ok = $true; stopped = $true } | ConvertTo-Json -Compress }
catch { @{ ok = $false; code = 'engine_dispose_failed' } | ConvertTo-Json -Compress }
`;

class LocalConciergeWindowsVoiceMeeterError extends Error {
  constructor(message, code) {
    super(message);
    this.name = 'LocalConciergeWindowsVoiceMeeterError';
    this.code = code;
  }
}

function unavailable(platform, reason = 'unsupported_platform') {
  return Object.freeze({
    schemaVersion: WINDOWS_VOICEMEETER_ENGINE_SCHEMA_VERSION,
    profile: WINDOWS_VOICEMEETER_ENGINE_PROFILE,
    platform,
    ready: false,
    reason,
    readback: Object.freeze({}),
  });
}

function parseResult(stdout, platform) {
  if (typeof stdout !== 'string' || Buffer.byteLength(stdout, 'utf8') > MAX_OUTPUT_BYTES) return unavailable(platform, 'engine_probe_failed');
  let value;
  try { value = JSON.parse(stdout.trim()); } catch { return unavailable(platform, 'engine_probe_failed'); }
  if (!value || typeof value !== 'object' || Array.isArray(value) || typeof value.ok !== 'boolean') return unavailable(platform, 'engine_probe_failed');
  if (!value.ok) return unavailable(platform, typeof value.code === 'string' ? value.code : 'engine_setup_failed');
  const expected = {
    'Strip[3].B1': 1,
    'Strip[3].B2': 0,
    'Strip[4].B1': 0,
    'Strip[4].B2': 1,
  };
  const readback = {};
  for (const [key, wanted] of Object.entries(expected)) {
    const actual = Number(value.readback?.[key]);
    if (!Number.isFinite(actual) || Math.abs(actual - wanted) > 0.001) return unavailable(platform, 'bus_readback_failed');
    readback[key] = actual;
  }
  return Object.freeze({
    schemaVersion: WINDOWS_VOICEMEETER_ENGINE_SCHEMA_VERSION,
    profile: WINDOWS_VOICEMEETER_ENGINE_PROFILE,
    platform,
    ready: true,
    reason: 'ready',
    started: value.started === true,
    startedPid: Number.isSafeInteger(value.startedPid) ? value.startedPid : null,
    readback: Object.freeze(readback),
  });
}

function runPowerShellJson({
  execFileImpl = execFileDefault,
  script,
  env = process.env,
  timeoutMs = 10_000,
}) {
  const encoded = Buffer.from(script, 'utf16le').toString('base64');
  return new Promise((resolve) => {
    execFileImpl(
      'powershell.exe',
      ['-NoLogo', '-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-EncodedCommand', encoded],
      { windowsHide: true, timeout: timeoutMs, maxBuffer: MAX_OUTPUT_BYTES, env },
      (error, stdout) => resolve(error ? null : String(stdout)),
    );
  });
}

function createWindowsVoiceMeeterEngine({
  execFileImpl = execFileDefault,
  platform = process.platform,
  env = process.env,
  commandRunner = null,
} = {}) {
  if (typeof execFileImpl !== 'function' || !env || typeof env !== 'object'
    || (commandRunner !== null && typeof commandRunner !== 'function')) {
    throw new TypeError('The Windows VoiceMeeter engine dependencies are invalid.');
  }
  let state = null;
  let setupPromise = null;

  async function ensureReady() {
    if (platform !== 'win32') return unavailable(platform);
    if (state?.ready === true) return state;
    if (!setupPromise) {
      setupPromise = (async () => {
        const raw = commandRunner
          ? await commandRunner({ command: 'setup', profile: WINDOWS_VOICEMEETER_ENGINE_PROFILE })
          : await runPowerShellJson({ execFileImpl, script: WINDOWS_VOICEMEETER_ENGINE_SCRIPT, env });
        state = Object.freeze(commandRunner ? parseResult(JSON.stringify(raw), platform) : parseResult(raw, platform));
        return state;
      })().finally(() => { setupPromise = null; });
    }
    return setupPromise;
  }

  async function dispose() {
    const prior = state;
    state = null;
    if (platform !== 'win32' || !prior?.ready || prior.started !== true || !prior.startedPid) return;
    const disposeEnv = { ...env, CORTEX_VOICEMEETER_STARTED_PID: String(prior.startedPid) };
    if (commandRunner) {
      await commandRunner({ command: 'dispose', profile: WINDOWS_VOICEMEETER_ENGINE_PROFILE, pid: prior.startedPid });
      return;
    }
    await runPowerShellJson({ execFileImpl, script: WINDOWS_VOICEMEETER_DISPOSE_SCRIPT, env: disposeEnv, timeoutMs: 5_000 });
  }

  return Object.freeze({
    profile: WINDOWS_VOICEMEETER_ENGINE_PROFILE,
    ensureReady,
    status: () => state || unavailable(platform, 'not_started'),
    dispose,
  });
}

module.exports = {
  WINDOWS_VOICEMEETER_ENGINE_PROFILE,
  WINDOWS_VOICEMEETER_ENGINE_DLL_CANDIDATES,
  WINDOWS_VOICEMEETER_ENGINE_SCHEMA_VERSION,
  WINDOWS_VOICEMEETER_ENGINE_SCRIPT,
  WINDOWS_VOICEMEETER_DISPOSE_SCRIPT,
  LocalConciergeWindowsVoiceMeeterError,
  parseResult,
  createWindowsVoiceMeeterEngine,
};
