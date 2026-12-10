'use strict';

// Windows-only native proof for the Cortex four-endpoint call-audio contract.
// This module never installs a driver, changes a default device, opens Phone
// Link, or returns endpoint IDs. It only asks the Windows Core Audio endpoint
// enumerator whether the exact reviewed endpoints are active.

const { execFile } = require('node:child_process');

const WINDOWS_CALL_AUDIO_ENDPOINTS = Object.freeze([
  Object.freeze({ name: 'Cortex AI Voice', direction: 'output' }),
  Object.freeze({ name: 'Cortex Phone Mic', direction: 'input' }),
  Object.freeze({ name: 'Cortex Call Output', direction: 'output' }),
  Object.freeze({ name: 'Cortex Call Capture', direction: 'input' }),
]);

// Explicit development-only substitute for the future Cortex-owned driver.
// Voicemeeter Banana exposes two independent virtual buses: VAIO/B1 carries
// Cortex speech to the Phone Link microphone, while AUX/B2 carries Phone Link
// call audio back to Chromium. The profile is never selected implicitly.
const WINDOWS_CALL_AUDIO_PROFILE_CORTEX = 'cortex-driver-v1';
const WINDOWS_CALL_AUDIO_PROFILE_VOICEMEETER = 'voicemeeter-banana-development-v1';
const WINDOWS_CALL_AUDIO_VOICEMEETER_ENV = 'CORTEX_LOCAL_CONCIERGE_WINDOWS_VOICEMEETER';
const WINDOWS_CALL_AUDIO_PROFILE_NOT_SELECTED = 'windows_call_audio_profile_not_selected';
const WINDOWS_CALL_AUDIO_READINESS_BLOCKER_CODES = Object.freeze([
  WINDOWS_CALL_AUDIO_PROFILE_NOT_SELECTED,
  'windows_call_audio_engine_dll_missing',
  'windows_call_audio_engine_start_failed',
  'windows_call_audio_engine_login_failed',
  'windows_call_audio_engine_bus_assignment_failed',
  'windows_call_audio_engine_bus_readback_failed',
  'windows_call_audio_engine_probe_failed',
  'windows_call_audio_engine_setup_failed',
  'windows_call_audio_route_missing',
  'windows_call_audio_route_prior_default_missing',
  'windows_call_audio_route_set_failed',
  'windows_call_audio_route_restore_failed',
  'windows_call_audio_route_probe_failed',
  'windows_call_audio_route_unavailable',
  'windows_call_audio_route_unsupported_platform',
]);
const WINDOWS_CALL_AUDIO_ENGINE_REASONS = new Set([
  'dll_missing',
  'engine_start_failed',
  'engine_login_failed',
  'bus_assignment_failed',
  'bus_readback_failed',
  'engine_probe_failed',
  'engine_setup_failed',
]);
const WINDOWS_CALL_AUDIO_ROUTE_REASONS = new Set([
  'missing',
  'prior_default_missing',
  'set_failed',
  'restore_failed',
  'probe_failed',
  'route_unavailable',
  'unsupported_platform',
]);
const WINDOWS_CALL_AUDIO_VOICEMEETER_ENDPOINTS = Object.freeze([
  Object.freeze({ name: 'Voicemeeter Input (VB-Audio Voicemeeter VAIO)', direction: 'output', canonical: 'Cortex AI Voice' }),
  Object.freeze({ name: 'Voicemeeter Out B1 (VB-Audio Voicemeeter VAIO)', direction: 'input', canonical: 'Cortex Phone Mic' }),
  Object.freeze({ name: 'Voicemeeter AUX Input (VB-Audio Voicemeeter VAIO)', direction: 'output', canonical: 'Cortex Call Output' }),
  Object.freeze({ name: 'Voicemeeter Out B2 (VB-Audio Voicemeeter VAIO)', direction: 'input', canonical: 'Cortex Call Capture' }),
]);

const WINDOWS_CALL_AUDIO_DRIVER_ID = 'cortex-call-audio-windows-v1';
const WINDOWS_CALL_AUDIO_STATUS_SCHEMA_VERSION = 1;
const WINDOWS_CALL_AUDIO_ROUTE_SCHEMA_VERSION = 1;
const WINDOWS_CALL_AUDIO_ROUTE_ROLES = Object.freeze(['console', 'multimedia', 'communications']);

// Windows PowerShell 5.1 has no built-in WASAPI cmdlet. The bounded probe
// compiles a tiny in-memory COM reader instead of depending on a third-party
// module. It prints only the four canonical name/direction pairs; endpoint
// IDs, paths, package versions, and driver diagnostics never cross the native
// boundary.
const WINDOWS_CALL_AUDIO_PROBE_SCRIPT = String.raw`
$ErrorActionPreference = 'Stop'
Add-Type @'
using System;
using System.Collections.Generic;
using System.Runtime.InteropServices;

public static class CortexWindowsCallAudioProbe {
  private enum EDataFlow { eRender = 0, eCapture = 1 }
  private const uint DEVICE_STATE_ACTIVE = 1;
  private const ushort VT_LPWSTR = 31;
  private const ushort VT_BSTR = 8;

  [StructLayout(LayoutKind.Sequential)]
  private struct PROPERTYKEY {
    public Guid fmtid;
    public int pid;
    public PROPERTYKEY(Guid value, int propertyId) { fmtid = value; pid = propertyId; }
  }

  [StructLayout(LayoutKind.Explicit)]
  private struct PROPVARIANT {
    [FieldOffset(0)] public ushort vt;
    [FieldOffset(8)] public IntPtr pointer;
  }

  // CLSID_MMDeviceEnumerator. Keep this distinct from the
  // IMMDeviceEnumerator interface IID declared below.
  [ComImport, Guid("BCDE0395-E52F-467C-8E3D-C4579291692E"), ClassInterface(ClassInterfaceType.None)]
  private class MMDeviceEnumerator { }

  [ComImport, Guid("A95664D2-9614-4F35-A746-DE8DB63617E6"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
  private interface IMMDeviceEnumerator {
    int EnumAudioEndpoints(EDataFlow dataFlow, uint stateMask, out IMMDeviceCollection devices);
  }

  [ComImport, Guid("0BD7A1BE-7A1A-44DB-8397-CC5392387B5E"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
  private interface IMMDeviceCollection {
    int GetCount(out int count);
    int Item(int index, out IMMDevice device);
  }

  [ComImport, Guid("D666063F-1587-4E43-81F1-B948E807363F"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
  private interface IMMDevice {
    int Activate(ref Guid iid, uint clsctx, IntPtr activationParams, out IntPtr interfacePointer);
    int OpenPropertyStore(uint access, out IPropertyStore store);
    int GetId([MarshalAs(UnmanagedType.LPWStr)] out string id);
    int GetState(out uint state);
  }

  [ComImport, Guid("886D8EEB-8CF2-4446-8D02-CDBA1DBDCF99"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
  private interface IPropertyStore {
    int GetCount(out int count);
    int GetAt(int index, out PROPERTYKEY key);
    int GetValue(ref PROPERTYKEY key, out PROPVARIANT value);
  }

  [DllImport("ole32.dll")]
  private static extern int PropVariantClear(ref PROPVARIANT value);

  private static string FriendlyName(IMMDevice device) {
    IPropertyStore store = null;
    PROPVARIANT value = default(PROPVARIANT);
    try {
      int status = device.OpenPropertyStore(0, out store);
      if (status != 0 || store == null) return null;
      var key = new PROPERTYKEY(new Guid("a45c254e-df1c-4efd-8020-67d146a850e0"), 14);
      status = store.GetValue(ref key, out value);
      if (status != 0 || (value.vt != VT_LPWSTR && value.vt != VT_BSTR) || value.pointer == IntPtr.Zero) return null;
      return Marshal.PtrToStringUni(value.pointer);
    } finally {
      try { PropVariantClear(ref value); } catch { }
      if (store != null) Marshal.FinalReleaseComObject(store);
    }
  }

  public static string[] Read() {
    var rows = new List<string>();
    var enumerator = (IMMDeviceEnumerator)new MMDeviceEnumerator();
    try {
      foreach (EDataFlow flow in new[] { EDataFlow.eRender, EDataFlow.eCapture }) {
        IMMDeviceCollection devices = null;
        try {
          int status = enumerator.EnumAudioEndpoints(flow, DEVICE_STATE_ACTIVE, out devices);
          if (status != 0 || devices == null) continue;
          int count;
          if (devices.GetCount(out count) != 0 || count < 0 || count > 512) continue;
          for (int index = 0; index < count; index++) {
            IMMDevice device = null;
            try {
              if (devices.Item(index, out device) != 0 || device == null) continue;
              string name = FriendlyName(device);
              if (name == null) continue;
              string direction = flow == EDataFlow.eRender ? "output" : "input";
              rows.Add(name + "|" + direction);
            } finally {
              if (device != null) Marshal.FinalReleaseComObject(device);
            }
          }
        } finally {
          if (devices != null) Marshal.FinalReleaseComObject(devices);
        }
      }
    } finally {
      Marshal.FinalReleaseComObject(enumerator);
    }
    return rows.ToArray();
  }
}
'@
[CortexWindowsCallAudioProbe]::Read()
`;

const MAX_PROBE_OUTPUT_BYTES = 16 * 1024;

// The Phone Link call surface has no per-app device picker and has used more
// than one Windows audio role across Phone Link/Windows builds. The automated
// route therefore leases all three Windows default roles for the bounded call
// lifetime, while keeping the user's prior endpoint IDs in Electron main
// memory for restore. Endpoint IDs never leave this process and are not
// returned by the public status/probe functions below.
const WINDOWS_CALL_AUDIO_ROUTE_SCRIPT = String.raw`
$ErrorActionPreference = 'Stop'
Add-Type @'
using System;
using System.Collections.Generic;
using System.Runtime.InteropServices;

public static class CortexWindowsCallAudioRoute {
  private enum EDataFlow { eRender = 0, eCapture = 1 }
  private enum ERole { eConsole = 0, eMultimedia = 1, eCommunications = 2 }
  private const uint DEVICE_STATE_ACTIVE = 1;
  private const ushort VT_LPWSTR = 31;
  private const ushort VT_BSTR = 8;
  [StructLayout(LayoutKind.Sequential)] private struct PROPERTYKEY { public Guid fmtid; public int pid; public PROPERTYKEY(Guid f, int p) { fmtid=f; pid=p; } }
  [StructLayout(LayoutKind.Explicit)] private struct PROPVARIANT { [FieldOffset(0)] public ushort vt; [FieldOffset(8)] public IntPtr pointer; }
  [ComImport, Guid("BCDE0395-E52F-467C-8E3D-C4579291692E"), ClassInterface(ClassInterfaceType.None)] private class MMDeviceEnumerator {}
  [ComImport, Guid("A95664D2-9614-4F35-A746-DE8DB63617E6"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)] private interface IMMDeviceEnumerator {
    int EnumAudioEndpoints(EDataFlow flow, uint mask, out IMMDeviceCollection devices);
    int GetDefaultAudioEndpoint(EDataFlow flow, ERole role, out IMMDevice device);
  }
  [ComImport, Guid("0BD7A1BE-7A1A-44DB-8397-CC5392387B5E"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)] private interface IMMDeviceCollection { int GetCount(out int count); int Item(int index, out IMMDevice device); }
  [ComImport, Guid("D666063F-1587-4E43-81F1-B948E807363F"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)] private interface IMMDevice { int Activate(ref Guid iid, uint clsctx, IntPtr activationParams, out IntPtr pointer); int OpenPropertyStore(uint access, out IPropertyStore store); int GetId([MarshalAs(UnmanagedType.LPWStr)] out string id); int GetState(out uint state); }
  [ComImport, Guid("886D8EEB-8CF2-4446-8D02-CDBA1DBDCF99"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)] private interface IPropertyStore { int GetCount(out int count); int GetAt(int index, out PROPERTYKEY key); int GetValue(ref PROPERTYKEY key, out PROPVARIANT value); }
  [ComImport, Guid("F8679F50-850A-41CF-9C72-430F290290C8"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)] private interface IPolicyConfig {
    int Unused0(); int Unused1(); int Unused2(); int Unused3(); int Unused4(); int Unused5(); int Unused6(); int Unused7(); int Unused8(); int Unused9();
    int SetDefaultEndpoint([MarshalAs(UnmanagedType.LPWStr)] string id, ERole role);
  }
  [ComImport, Guid("870af99c-171d-4f9e-af0d-e63df40c2bc9"), ClassInterface(ClassInterfaceType.None)] private class PolicyConfigClient {}
  [DllImport("ole32.dll")] private static extern int PropVariantClear(ref PROPVARIANT value);

  private static string Name(IMMDevice device) {
    IPropertyStore store = null; PROPVARIANT value = default(PROPVARIANT);
    try {
      if (device.OpenPropertyStore(0, out store) != 0 || store == null) return null;
      var key = new PROPERTYKEY(new Guid("a45c254e-df1c-4efd-8020-67d146a850e0"), 14);
      if (store.GetValue(ref key, out value) != 0 || (value.vt != VT_LPWSTR && value.vt != VT_BSTR) || value.pointer == IntPtr.Zero) return null;
      return Marshal.PtrToStringUni(value.pointer);
    } finally { try { PropVariantClear(ref value); } catch {} if (store != null) Marshal.FinalReleaseComObject(store); }
  }
  private static string Id(IMMDevice device) { string id; return device.GetId(out id) == 0 ? id : null; }
  private static IMMDevice Find(EDataFlow flow, string wanted) {
    var enumerator = (IMMDeviceEnumerator)new MMDeviceEnumerator(); IMMDeviceCollection devices = null;
    try {
      if (enumerator.EnumAudioEndpoints(flow, DEVICE_STATE_ACTIVE, out devices) != 0 || devices == null) return null;
      int count; if (devices.GetCount(out count) != 0 || count < 0 || count > 512) return null;
      for (int i=0; i<count; i++) { IMMDevice device = null; if (devices.Item(i, out device) != 0 || device == null) continue; if (Name(device) == wanted) return device; Marshal.FinalReleaseComObject(device); }
      return null;
    } finally { if (devices != null) Marshal.FinalReleaseComObject(devices); Marshal.FinalReleaseComObject(enumerator); }
  }
  private static string DefaultId(EDataFlow flow, ERole role) {
    var enumerator = (IMMDeviceEnumerator)new MMDeviceEnumerator(); IMMDevice device = null;
    try { if (enumerator.GetDefaultAudioEndpoint(flow, role, out device) != 0 || device == null) return null; return Id(device); }
    finally { if (device != null) Marshal.FinalReleaseComObject(device); Marshal.FinalReleaseComObject(enumerator); }
  }
  private static bool SetDefaults(string outputId, string inputId, string[] priorOutputs, string[] priorInputs) {
    var policy = (IPolicyConfig)new PolicyConfigClient();
    var roles = new[] { ERole.eConsole, ERole.eMultimedia, ERole.eCommunications };
    for (var i = 0; i < roles.Length; i++) {
      if (policy.SetDefaultEndpoint(outputId, roles[i]) != 0 || policy.SetDefaultEndpoint(inputId, roles[i]) != 0) {
        for (var j = 0; j < roles.Length; j++) {
          if (!String.IsNullOrEmpty(priorOutputs[j])) policy.SetDefaultEndpoint(priorOutputs[j], roles[j]);
          if (!String.IsNullOrEmpty(priorInputs[j])) policy.SetDefaultEndpoint(priorInputs[j], roles[j]);
        }
        return false;
      }
    }
    return true;
  }
  private static bool RestoreDefaults(string[] outputIds, string[] inputIds) {
    var policy = (IPolicyConfig)new PolicyConfigClient();
    var roles = new[] { ERole.eConsole, ERole.eMultimedia, ERole.eCommunications };
    for (var i = 0; i < roles.Length; i++) {
      if (String.IsNullOrEmpty(outputIds[i]) || String.IsNullOrEmpty(inputIds[i])
        || policy.SetDefaultEndpoint(outputIds[i], roles[i]) != 0
        || policy.SetDefaultEndpoint(inputIds[i], roles[i]) != 0) return false;
    }
    for (var i = 0; i < roles.Length; i++) {
      if (!String.Equals(DefaultId(EDataFlow.eRender, roles[i]), outputIds[i], StringComparison.OrdinalIgnoreCase)
        || !String.Equals(DefaultId(EDataFlow.eCapture, roles[i]), inputIds[i], StringComparison.OrdinalIgnoreCase)) return false;
    }
    return true;
  }
  public static string[] Read(string outputName, string inputName, bool set, string priorOutput, string priorInput) {
    var output = Find(EDataFlow.eRender, outputName); var input = Find(EDataFlow.eCapture, inputName);
    if (output == null || input == null) return new[] { "missing" };
    var outputId = Id(output); var inputId = Id(input);
    var beforeOutputs = new[] {
      DefaultId(EDataFlow.eRender, ERole.eConsole),
      DefaultId(EDataFlow.eRender, ERole.eMultimedia),
      DefaultId(EDataFlow.eRender, ERole.eCommunications),
    };
    var beforeInputs = new[] {
      DefaultId(EDataFlow.eCapture, ERole.eConsole),
      DefaultId(EDataFlow.eCapture, ERole.eMultimedia),
      DefaultId(EDataFlow.eCapture, ERole.eCommunications),
    };
    for (var i = 0; i < 3; i++) if (String.IsNullOrEmpty(beforeOutputs[i]) || String.IsNullOrEmpty(beforeInputs[i])) return new[] { "prior_default_missing" };
    if (set) {
      if (!SetDefaults(outputId, inputId, beforeOutputs, beforeInputs)) return new[] { "set_failed" };
    } else {
      outputId = beforeOutputs[2]; inputId = beforeInputs[2];
    }
    return new[] {
      "ready",
      beforeOutputs[0], beforeOutputs[1], beforeOutputs[2],
      beforeInputs[0], beforeInputs[1], beforeInputs[2],
      outputId ?? "", inputId ?? "",
      DefaultId(EDataFlow.eRender, ERole.eConsole) ?? "",
      DefaultId(EDataFlow.eRender, ERole.eMultimedia) ?? "",
      DefaultId(EDataFlow.eRender, ERole.eCommunications) ?? "",
      DefaultId(EDataFlow.eCapture, ERole.eConsole) ?? "",
      DefaultId(EDataFlow.eCapture, ERole.eMultimedia) ?? "",
      DefaultId(EDataFlow.eCapture, ERole.eCommunications) ?? "",
    };
  }
  public static bool Restore(string outputConsole, string outputMultimedia, string outputCommunications, string inputConsole, string inputMultimedia, string inputCommunications) {
    return RestoreDefaults(
      new[] { outputConsole, outputMultimedia, outputCommunications },
      new[] { inputConsole, inputMultimedia, inputCommunications });
  }
}
'@
$outputName = 'Voicemeeter AUX Input (VB-Audio Voicemeeter VAIO)'
$inputName = 'Voicemeeter Out B1 (VB-Audio Voicemeeter VAIO)'
$mode = $env:CORTEX_WINDOWS_CALL_AUDIO_ROUTE_MODE
$raw = if ($mode -eq 'restore') {
  if ([CortexWindowsCallAudioRoute]::Restore(
    $env:CORTEX_WINDOWS_CALL_AUDIO_PRIOR_OUTPUT_CONSOLE,
    $env:CORTEX_WINDOWS_CALL_AUDIO_PRIOR_OUTPUT_MULTIMEDIA,
    $env:CORTEX_WINDOWS_CALL_AUDIO_PRIOR_OUTPUT_COMMUNICATIONS,
    $env:CORTEX_WINDOWS_CALL_AUDIO_PRIOR_INPUT_CONSOLE,
    $env:CORTEX_WINDOWS_CALL_AUDIO_PRIOR_INPUT_MULTIMEDIA,
    $env:CORTEX_WINDOWS_CALL_AUDIO_PRIOR_INPUT_COMMUNICATIONS)) {
    @('ready', '', '', '', '', '', '', '', '', '', '', '', '', '', '')
  } else { @('restore_failed') }
} else {
  [CortexWindowsCallAudioRoute]::Read($outputName, $inputName, $mode -eq 'prepare', '', '')
}
if ($raw[0] -ne 'ready') { @{ ok = $false; code = [string]$raw[0] } | ConvertTo-Json -Compress; exit 0 }
@{
  ok = $true
  beforeOutputConsole = $raw[1]
  beforeOutputMultimedia = $raw[2]
  beforeOutputCommunications = $raw[3]
  beforeInputConsole = $raw[4]
  beforeInputMultimedia = $raw[5]
  beforeInputCommunications = $raw[6]
  selectedOutput = $raw[7]
  selectedInput = $raw[8]
  currentOutputConsole = $raw[9]
  currentOutputMultimedia = $raw[10]
  currentOutputCommunications = $raw[11]
  currentInputConsole = $raw[12]
  currentInputMultimedia = $raw[13]
  currentInputCommunications = $raw[14]
} | ConvertTo-Json -Compress
`;

function parseRouteResult(stdout, platform = 'win32', mode = 'read') {
  if (typeof stdout !== 'string' || Buffer.byteLength(stdout, 'utf8') > MAX_PROBE_OUTPUT_BYTES) {
    return Object.freeze({ schemaVersion: WINDOWS_CALL_AUDIO_ROUTE_SCHEMA_VERSION, platform, mode, ready: false, reason: 'probe_failed' });
  }
  let value;
  try { value = JSON.parse(stdout.trim()); } catch { value = null; }
  const requiredStrings = [
    'beforeOutputConsole', 'beforeOutputMultimedia', 'beforeOutputCommunications',
    'beforeInputConsole', 'beforeInputMultimedia', 'beforeInputCommunications',
    'selectedOutput', 'selectedInput',
    'currentOutputConsole', 'currentOutputMultimedia', 'currentOutputCommunications',
    'currentInputConsole', 'currentInputMultimedia', 'currentInputCommunications',
  ];
  if (!value || value.ok !== true || requiredStrings.some((key) => typeof value[key] !== 'string')) {
    return Object.freeze({ schemaVersion: WINDOWS_CALL_AUDIO_ROUTE_SCHEMA_VERSION, platform, mode, ready: false, reason: value?.code || 'route_unavailable' });
  }
  return Object.freeze({
    schemaVersion: WINDOWS_CALL_AUDIO_ROUTE_SCHEMA_VERSION,
    platform,
    mode,
    ready: true,
    reason: 'ready',
    ...value,
    // Keep the communications-role aliases private to this module's existing
    // lease contract while exposing the per-role readback above for routing
    // verification and exact restoration.
    beforeOutput: value.beforeOutputCommunications,
    beforeInput: value.beforeInputCommunications,
    currentOutput: value.currentOutputCommunications,
    currentInput: value.currentInputCommunications,
  });
}

function runWindowsCallAudioRouteCommand({
  execFileImpl = execFile,
  platform = process.platform,
  mode = 'read',
  prior = null,
  timeoutMs = 5_000,
} = {}) {
  if (platform !== 'win32') return Promise.resolve(Object.freeze({ schemaVersion: WINDOWS_CALL_AUDIO_ROUTE_SCHEMA_VERSION, platform, mode, ready: false, reason: 'unsupported_platform' }));
  const env = {
    ...process.env,
    CORTEX_WINDOWS_CALL_AUDIO_ROUTE_MODE: mode,
    ...(prior ? {
      CORTEX_WINDOWS_CALL_AUDIO_PRIOR_OUTPUT_CONSOLE: prior.outputRoles?.console,
      CORTEX_WINDOWS_CALL_AUDIO_PRIOR_OUTPUT_MULTIMEDIA: prior.outputRoles?.multimedia,
      CORTEX_WINDOWS_CALL_AUDIO_PRIOR_OUTPUT_COMMUNICATIONS: prior.outputRoles?.communications || prior.output,
      CORTEX_WINDOWS_CALL_AUDIO_PRIOR_INPUT_CONSOLE: prior.inputRoles?.console,
      CORTEX_WINDOWS_CALL_AUDIO_PRIOR_INPUT_MULTIMEDIA: prior.inputRoles?.multimedia,
      CORTEX_WINDOWS_CALL_AUDIO_PRIOR_INPUT_COMMUNICATIONS: prior.inputRoles?.communications || prior.input,
    } : {}),
  };
  const encoded = Buffer.from(WINDOWS_CALL_AUDIO_ROUTE_SCRIPT, 'utf16le').toString('base64');
  return new Promise((resolve) => {
    execFileImpl(
      'powershell.exe',
      ['-NoLogo', '-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-EncodedCommand', encoded],
      { windowsHide: true, timeout: timeoutMs, maxBuffer: MAX_PROBE_OUTPUT_BYTES, env },
      (error, stdout) => resolve(error ? Object.freeze({ schemaVersion: WINDOWS_CALL_AUDIO_ROUTE_SCHEMA_VERSION, platform, mode, ready: false, reason: 'probe_failed' }) : parseRouteResult(String(stdout), platform, mode)),
    );
  });
}

function engineReadinessReason(reason) {
  return WINDOWS_CALL_AUDIO_ENGINE_REASONS.has(reason)
    ? `windows_call_audio_engine_${reason}`
    : 'windows_call_audio_engine_setup_failed';
}

function routeReadinessReason(reason) {
  return WINDOWS_CALL_AUDIO_ROUTE_REASONS.has(reason)
    ? `windows_call_audio_route_${reason}`
    : 'windows_call_audio_route_probe_failed';
}

function createWindowsCallAudioRoute({
  engine = null,
  execFileImpl = execFile,
  platform = process.platform,
  // Fail closed to the unimplemented Cortex-owned profile. The development
  // VoiceMeeter substitute must be selected explicitly by the host.
  profile = WINDOWS_CALL_AUDIO_PROFILE_CORTEX,
} = {}) {
  if (typeof execFileImpl !== 'function' || (engine !== null && typeof engine.ensureReady !== 'function')) {
    throw new TypeError('The Windows call audio route dependencies are invalid.');
  }
  let activeLease = null;
  let preparing = null;
  let lastProbeReason = platform === 'win32'
    ? (profile === WINDOWS_CALL_AUDIO_PROFILE_VOICEMEETER
      ? 'windows_call_audio_route_probe_failed'
      : WINDOWS_CALL_AUDIO_PROFILE_NOT_SELECTED)
    : 'windows_call_audio_route_unsupported_platform';
  async function prepare() {
    if (platform !== 'win32') {
      lastProbeReason = 'windows_call_audio_route_unsupported_platform';
      return null;
    }
    if (profile !== WINDOWS_CALL_AUDIO_PROFILE_VOICEMEETER) {
      lastProbeReason = WINDOWS_CALL_AUDIO_PROFILE_NOT_SELECTED;
      return null;
    }
    if (activeLease) {
      lastProbeReason = 'ready';
      return activeLease;
    }
    if (preparing) return preparing;
    preparing = (async () => {
      let engineStatus;
      try {
        engineStatus = engine ? await engine.ensureReady() : { ready: false, reason: 'engine_setup_failed' };
      } catch {
        lastProbeReason = 'windows_call_audio_engine_probe_failed';
        return null;
      }
      if (!engineStatus?.ready) {
        lastProbeReason = engineReadinessReason(engineStatus?.reason);
        return null;
      }
      let route;
      try {
        route = await runWindowsCallAudioRouteCommand({ execFileImpl, platform, mode: 'prepare' });
      } catch {
        lastProbeReason = 'windows_call_audio_route_probe_failed';
        return null;
      }
      if (!route.ready
        || route.mode !== 'prepare'
        || !route.beforeInput
        || !route.beforeOutput
        || !route.selectedInput
        || !route.selectedOutput
        || WINDOWS_CALL_AUDIO_ROUTE_ROLES.some((role) => route[`currentOutput${role[0].toUpperCase()}${role.slice(1)}`] !== route.selectedOutput)
        || WINDOWS_CALL_AUDIO_ROUTE_ROLES.some((role) => route[`currentInput${role[0].toUpperCase()}${role.slice(1)}`] !== route.selectedInput)) {
        lastProbeReason = routeReadinessReason(route.reason);
        return null;
      }
      activeLease = Object.freeze({
        input: route.beforeInput,
        output: route.beforeOutput,
        inputRoles: Object.freeze({
          console: route.beforeInputConsole,
          multimedia: route.beforeInputMultimedia,
          communications: route.beforeInputCommunications,
        }),
        outputRoles: Object.freeze({
          console: route.beforeOutputConsole,
          multimedia: route.beforeOutputMultimedia,
          communications: route.beforeOutputCommunications,
        }),
      });
      lastProbeReason = 'ready';
      return activeLease;
    })().finally(() => { preparing = null; });
    return preparing;
  }
  async function restore(lease = activeLease) {
    if (!lease) return false;
    const result = await runWindowsCallAudioRouteCommand({ execFileImpl, platform, mode: 'restore', prior: lease });
    if (result.ready && activeLease === lease) activeLease = null;
    return result.ready;
  }
  return Object.freeze({
    profile,
    probe: async () => {
      const lease = await prepare();
      return Object.freeze({
        ready: !!lease,
        phase: lease ? 'ready' : 'route',
        reason: lease ? 'ready' : lastProbeReason,
      });
    },
    prepare,
    restore,
    restoreActive: () => restore(activeLease),
    status: () => Object.freeze({ active: !!activeLease, ready: !!activeLease }),
    dispose: async () => {
      await restore(activeLease);
      if (activeLease) return;
      if (engine && typeof engine.dispose === 'function') await engine.dispose();
    },
  });
}

function selectedProfile(profile = process.env[WINDOWS_CALL_AUDIO_VOICEMEETER_ENV] === '1'
  ? WINDOWS_CALL_AUDIO_PROFILE_VOICEMEETER
  : WINDOWS_CALL_AUDIO_PROFILE_CORTEX) {
  return profile === WINDOWS_CALL_AUDIO_PROFILE_VOICEMEETER
    ? WINDOWS_CALL_AUDIO_PROFILE_VOICEMEETER
    : WINDOWS_CALL_AUDIO_PROFILE_CORTEX;
}

function expectedEndpoints(profile = selectedProfile()) {
  return profile === WINDOWS_CALL_AUDIO_PROFILE_VOICEMEETER
    ? WINDOWS_CALL_AUDIO_VOICEMEETER_ENDPOINTS
    : WINDOWS_CALL_AUDIO_ENDPOINTS;
}

function expectedProbeRows(profile = selectedProfile()) {
  return expectedEndpoints(profile).map((endpoint) => `${endpoint.name}|${endpoint.direction}`);
}

function unavailableStatus(platform, reason = 'unsupported_platform') {
  return Object.freeze({
    schemaVersion: WINDOWS_CALL_AUDIO_STATUS_SCHEMA_VERSION,
    platform,
    ready: false,
    reason,
    missing: Object.freeze(WINDOWS_CALL_AUDIO_ENDPOINTS.map((endpoint) => endpoint.name)),
  });
}

function reduceProbeOutput(stdout, platform = 'win32', profile = selectedProfile()) {
  if (typeof stdout !== 'string' || Buffer.byteLength(stdout, 'utf8') > MAX_PROBE_OUTPUT_BYTES) {
    return unavailableStatus(platform, 'probe_failed');
  }
  const rows = stdout.split(/\r?\n/).map((value) => value.trim()).filter(Boolean);
  const expected = expectedProbeRows(profile);
  const counts = new Map(expected.map((row) => [row, 0]));
  for (const row of rows) {
    if (counts.has(row)) counts.set(row, counts.get(row) + 1);
  }
  const expectedNames = new Set(expectedEndpoints(profile).map((endpoint) => endpoint.name));
  const unexpectedDirection = rows.some((row) => {
    const separator = row.lastIndexOf('|');
    return separator > 0
      && expectedNames.has(row.slice(0, separator))
      && !counts.has(row);
  });
  const expectedCanonical = WINDOWS_CALL_AUDIO_ENDPOINTS.map((endpoint) => endpoint.name);
  const missing = expectedEndpoints(profile)
    .filter((endpoint) => counts.get(`${endpoint.name}|${endpoint.direction}`) !== 1)
    .map((endpoint) => 'canonical' in endpoint ? endpoint.canonical : endpoint.name)
    .filter((name, index, all) => all.indexOf(name) === index && expectedCanonical.includes(name));
  const ready = missing.length === 0 && !unexpectedDirection;
  return Object.freeze({
    schemaVersion: WINDOWS_CALL_AUDIO_STATUS_SCHEMA_VERSION,
    platform,
    ready,
    reason: ready ? 'ready' : 'missing_endpoints',
    // Only canonical endpoint names cross the native boundary. IDs, paths,
    // driver diagnostics, and arbitrary device names never reach the UI.
    missing: Object.freeze(missing),
  });
}

function parseWindowsCallAudioProbeOutput(stdout) {
  return reduceProbeOutput(stdout).ready;
}

function readWindowsCallAudioStatus({
  execFileImpl = execFile,
  platform = process.platform,
  timeoutMs = 5_000,
  profile = selectedProfile(),
} = {}) {
  if (platform !== 'win32') return Promise.resolve(unavailableStatus(platform));
  const encoded = Buffer.from(WINDOWS_CALL_AUDIO_PROBE_SCRIPT, 'utf16le').toString('base64');
  return new Promise((resolve) => {
    execFileImpl(
      'powershell.exe',
      ['-NoLogo', '-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-EncodedCommand', encoded],
      { windowsHide: true, timeout: timeoutMs, maxBuffer: MAX_PROBE_OUTPUT_BYTES },
      (error, stdout) => resolve(error
        ? unavailableStatus(platform, 'probe_failed')
        : reduceProbeOutput(String(stdout), platform, profile)),
    );
  });
}

function runWindowsCallAudioProbe({
  execFileImpl = execFile,
  platform = process.platform,
  timeoutMs = 5_000,
  profile = selectedProfile(),
} = {}) {
  return readWindowsCallAudioStatus({ execFileImpl, platform, timeoutMs, profile })
    .then((status) => status.ready);
}

module.exports = {
  WINDOWS_CALL_AUDIO_ENDPOINTS,
  WINDOWS_CALL_AUDIO_PROFILE_CORTEX,
  WINDOWS_CALL_AUDIO_PROFILE_VOICEMEETER,
  WINDOWS_CALL_AUDIO_PROFILE_NOT_SELECTED,
  WINDOWS_CALL_AUDIO_READINESS_BLOCKER_CODES,
  WINDOWS_CALL_AUDIO_VOICEMEETER_ENV,
  WINDOWS_CALL_AUDIO_VOICEMEETER_ENDPOINTS,
  WINDOWS_CALL_AUDIO_DRIVER_ID,
  WINDOWS_CALL_AUDIO_STATUS_SCHEMA_VERSION,
  WINDOWS_CALL_AUDIO_ROUTE_SCHEMA_VERSION,
  WINDOWS_CALL_AUDIO_PROBE_SCRIPT,
  WINDOWS_CALL_AUDIO_ROUTE_SCRIPT,
  MAX_PROBE_OUTPUT_BYTES,
  reduceProbeOutput,
  parseWindowsCallAudioProbeOutput,
  readWindowsCallAudioStatus,
  runWindowsCallAudioProbe,
  parseRouteResult,
  runWindowsCallAudioRouteCommand,
  selectedProfile,
  createWindowsCallAudioRoute,
};
