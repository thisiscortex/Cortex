'use strict';

// Fixed Phone Link UI Automation runner for the Windows Local Concierge path.
// The only mutable value that crosses into PowerShell is the already sealed
// E.164 target on the dial command.  Selectors, app identity, timeouts, and
// state predicates are all compiled into this module; renderer/provider input
// can never supply a UI selector, script, or process name.

const { spawn: spawnDefault } = require('node:child_process');
const { gzipSync } = require('node:zlib');

const WINDOWS_PHONE_LINK_APP_ID = 'Microsoft.YourPhone_8wekyb3d8bbwe!App';
const WINDOWS_PHONE_LINK_AUTOMATION_BUILD = 'phone-link-uia-v21';
const WINDOWS_PHONE_LINK_OS_BUILD = 'windows-uia-v1';
const WINDOWS_PHONE_LINK_SCRIPT_ENV = 'CORTEX_PHONE_LINK_AUTOMATION_GZIP_B64';
const PHONE_NUMBER = /^\+[1-9]\d{7,14}$/;
const MAX_OUTPUT_BYTES = 32 * 1024;
const COMMAND_TIMEOUTS = Object.freeze({
  probe: 12_000,
  probe_inbound: 12_000,
  observe_inbound: 12_000,
  dial: 50_000,
  // PowerShell startup plus the bounded post-answer state monitor can reach
  // the old 20s ceiling before it returns its native evidence.
  answer_inbound: 45_000,
  monitor: 90_000,
  monitor_end: 150_000,
  reconcile_idle: 12_000,
  hangup: 30_000,
});
const COMMANDS = new Set(Object.keys(COMMAND_TIMEOUTS));
const DIAGNOSTIC_STATES = new Set(['idle', 'ringing', 'connected', 'dialing', 'ended', 'unknown']);
const DIAGNOSTIC_CURRENT_CALLS = new Set(['idle', 'busy', 'unknown']);
const DIAGNOSTIC_CONNECTION_PROOFS = new Set([
  'end_control_and_duration',
  'end_control_only',
  'windows_call_object_active',
  'windows_call_object_ended',
  'windows_calls_talking',
]);

function diagnosticOutcome(command, result, ms) {
  const outcome = {
    event: 'windows_phone_automation_command',
    command,
    ok: result?.ok === true,
    ms,
  };
  if (DIAGNOSTIC_STATES.has(result?.state)) outcome.state = result.state;
  if (command === 'probe' && DIAGNOSTIC_CURRENT_CALLS.has(result?.currentCall)) {
    outcome.current_call = result.currentCall;
  }
  if (command === 'probe' && typeof result?.accumulatorEmpty === 'boolean') {
    outcome.accumulator_empty = result.accumulatorEmpty;
  }
  if ((command === 'answer_inbound' || command === 'observe_inbound' || command === 'monitor'
      || command === 'monitor_end' || command === 'hangup')
    && DIAGNOSTIC_CONNECTION_PROOFS.has(result?.proof)) {
    outcome.connection_proof = result.proof;
  }
  if (result?.ok !== true) {
    outcome.code = typeof result?.code === 'string' && /^[a-z0-9_]{1,80}$/.test(result.code)
      ? result.code
      : 'windows_phone_automation_unknown';
  }
  return outcome;
}

class LocalConciergeWindowsPhoneAutomationError extends Error {
  constructor(message, code) {
    super(message);
    this.name = 'LocalConciergeWindowsPhoneAutomationError';
    this.code = code;
  }
}

function automationError(message, code) {
  throw new LocalConciergeWindowsPhoneAutomationError(message, code);
}

function exactRequest(input) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    automationError('The Windows Phone Link automation request is invalid.', 'windows_phone_automation_invalid');
  }
  const keys = Object.keys(input).sort();
  const expected = input.command === 'dial' ? ['command', 'phone'] : ['command'];
  if (keys.length !== expected.length || keys.some((key, index) => key !== expected[index])) {
    automationError('The Windows Phone Link automation request is invalid.', 'windows_phone_automation_invalid');
  }
  if (!COMMANDS.has(input.command) || (input.command === 'dial' && !PHONE_NUMBER.test(input.phone))) {
    automationError('The Windows Phone Link automation request is invalid.', 'windows_phone_automation_invalid');
  }
  return Object.freeze(input.command === 'dial'
    ? { command: input.command, phone: input.phone }
    : { command: input.command });
}

function exactSignal(options) {
  const signal = options?.signal;
  if (signal === undefined) return null;
  if (!signal || typeof signal.aborted !== 'boolean'
    || typeof signal.addEventListener !== 'function'
    || typeof signal.removeEventListener !== 'function') {
    automationError('The Windows Phone Link automation options are invalid.', 'windows_phone_automation_invalid');
  }
  return signal;
}

// PowerShell 5.1 has System.Windows.Automation through the desktop .NET
// assemblies. The child is deliberately long-lived so probe/dial/monitor/
// hangup share one UIA client and do not race separate process startup/tree
// snapshots. It emits only the fixed JSON result schema below.
const WINDOWS_PHONE_LINK_AUTOMATION_SCRIPT = String.raw`
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName UIAutomationClient
Add-Type -AssemblyName UIAutomationTypes
try { Add-Type -AssemblyName System.Runtime.WindowsRuntime } catch { }
Add-Type @'
using System;
using System.Runtime.InteropServices;
public static class CortexPhoneLinkInput {
  [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr hWnd);
  [DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr hWnd, int nCmdShow);
  [DllImport("user32.dll")] public static extern bool BringWindowToTop(IntPtr hWnd);
  [DllImport("user32.dll")] public static extern IntPtr SetActiveWindow(IntPtr hWnd);
  [DllImport("user32.dll")] public static extern IntPtr SetFocus(IntPtr hWnd);
  [DllImport("user32.dll")] public static extern void SwitchToThisWindow(IntPtr hWnd, bool fAltTab);
  [DllImport("user32.dll")] public static extern bool IsWindow(IntPtr hWnd);
  [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr hWnd, IntPtr processId);
  [DllImport("kernel32.dll")] public static extern uint GetCurrentThreadId();
  [DllImport("user32.dll")] public static extern bool AttachThreadInput(uint idAttach, uint idAttachTo, bool fAttach);
  [DllImport("user32.dll")] public static extern bool SetCursorPos(int x, int y);
  [DllImport("user32.dll")] public static extern bool GetCursorPos(out POINT point);
  [DllImport("user32.dll")] public static extern void mouse_event(uint flags, uint dx, uint dy, uint data, UIntPtr extra);
  [DllImport("user32.dll")] public static extern void keybd_event(byte key, byte scan, uint flags, UIntPtr extra);
  [StructLayout(LayoutKind.Sequential)] public struct POINT { public int X; public int Y; }
  public const uint MouseLeftDown = 0x0002;
  public const uint MouseLeftUp = 0x0004;
  public const uint KeyUp = 0x0002;
}
'@

$AppId = '${WINDOWS_PHONE_LINK_APP_ID}'
$PhoneLinkProcessName = 'PhoneExperienceHost'
$EndCallAutomationIds = @('EndCallButton', 'EndCallButtonAutomationId', 'ButtonEndCall')
$DurationAutomationIds = @('CallDuration', 'CallDurationText', 'CallTimer', 'ElapsedTime')
$DigitIds = @('Button0','Button1','Button2','Button3','Button4','Button5','Button6','Button7','Button8','Button9')
$MaxAccumulatorClears = 32
$AccumulatorPollMilliseconds = 50
$AccumulatorPollTimeoutMilliseconds = 2000
$FocusAttemptCount = 8
$FocusPollMilliseconds = 100
$KeyboardFocusPollMilliseconds = 40
$KeyboardFocusTimeoutMilliseconds = 400
$DialerViewPollMilliseconds = 100
$DialerViewPollTimeoutMilliseconds = 4000
$PlusHoldMilliseconds = 700
$VirtualKeyBackspace = 0x08
$VirtualKeySpace = 0x20
$VirtualKeyByDigit = @{
  '0' = 0x30; '1' = 0x31; '2' = 0x32; '3' = 0x33; '4' = 0x34
  '5' = 0x35; '6' = 0x36; '7' = 0x37; '8' = 0x38; '9' = 0x39
}

function Emit($value) {
  [Console]::Out.WriteLine(($value | ConvertTo-Json -Compress -Depth 5))
  [Console]::Out.Flush()
}

function Fail([string]$code) { Emit @{ ok = $false; code = $code } }

function NameOf($element) {
  try { return [string]$element.Current.Name } catch { return '' }
}

function AutomationIdOf($element) {
  try { return [string]$element.Current.AutomationId } catch { return '' }
}

function IsVisibleEnabled($element) {
  try { return !$element.Current.IsOffscreen -and $element.Current.IsEnabled } catch { return $false }
}

function FocusPhoneWindow($window) {
  try {
    $handle = [IntPtr]$window.Current.NativeWindowHandle
    if ($handle -eq [IntPtr]::Zero -or ![CortexPhoneLinkInput]::IsWindow($handle)) {
      return 'phone_link_window_focus_failed'
    }

    # A hidden PowerShell child is not always allowed to make a UWP window
    # foreground on its first call, even when Cortex launched that child from
    # the foreground. Attach to both the current foreground and target input
    # queues before activation; attaching only to the current foreground queue
    # is insufficient when VS Code or another desktop app owns the foreground.
    # Retry the bounded activation sequence and verify the actual foreground
    # handle before any keyboard input is sent.
    # Never send a key until the foreground handle reads back as Phone Link.
    for ($attempt = 0; $attempt -lt $FocusAttemptCount; $attempt++) {
      if ([CortexPhoneLinkInput]::GetForegroundWindow() -eq $handle) { return '' }
      [void][CortexPhoneLinkInput]::ShowWindow($handle, 9)
      [void][CortexPhoneLinkInput]::BringWindowToTop($handle)
      $attachedThreads = @()
      try {
        $foreground = [CortexPhoneLinkInput]::GetForegroundWindow()
        $foregroundThread = if ($foreground -eq [IntPtr]::Zero) { 0 } else {
          [CortexPhoneLinkInput]::GetWindowThreadProcessId($foreground, [IntPtr]::Zero)
        }
        $targetThread = [CortexPhoneLinkInput]::GetWindowThreadProcessId($handle, [IntPtr]::Zero)
        $currentThread = [CortexPhoneLinkInput]::GetCurrentThreadId()
        foreach ($thread in @($foregroundThread, $targetThread)) {
          if ($thread -ne 0 -and $thread -ne $currentThread -and $attachedThreads -notcontains $thread) {
            if ([CortexPhoneLinkInput]::AttachThreadInput($currentThread, $thread, $true)) {
              $attachedThreads += $thread
            }
          }
        }
        [void][CortexPhoneLinkInput]::SetActiveWindow($handle)
        [void][CortexPhoneLinkInput]::SetForegroundWindow($handle)
        # This targeted activation fallback is used only after the exact
        # PhoneExperienceHost handle has been validated and the input queues
        # have been joined. It does not synthesize a click or keyboard input.
        [CortexPhoneLinkInput]::SwitchToThisWindow($handle, $true)
        [void][CortexPhoneLinkInput]::SetActiveWindow($handle)
        [void][CortexPhoneLinkInput]::SetFocus($handle)
        [void][CortexPhoneLinkInput]::SetForegroundWindow($handle)
      } finally {
        foreach ($thread in @($attachedThreads | Select-Object -Unique)) {
          [void][CortexPhoneLinkInput]::AttachThreadInput(
            [CortexPhoneLinkInput]::GetCurrentThreadId(),
            $thread,
            $false)
        }
      }
      Start-Sleep -Milliseconds $FocusPollMilliseconds
      if ([CortexPhoneLinkInput]::GetForegroundWindow() -eq $handle) { return '' }
    }
    return 'phone_link_window_focus_failed'
  } catch { return 'phone_link_window_focus_failed' }
}

function FocusKeyboardControl($window, $element) {
  if ($null -eq $element) { return 'phone_link_keyboard_control_unavailable' }
  $automationId = AutomationIdOf $element
  $lastCode = 'phone_link_keyboard_focus_failed'
  for ($attempt = 0; $attempt -lt $FocusAttemptCount; $attempt++) {
    # Re-resolve fixed controls so a Phone Link view refresh cannot leave the
    # runner holding a stale AutomationElement reference.
    $target = if ($automationId) { FindById $window $automationId } else { $element }
    if ($null -eq $target -or !(IsVisibleEnabled $target)) {
      $lastCode = 'phone_link_keyboard_control_unavailable'
      Start-Sleep -Milliseconds $FocusPollMilliseconds
      continue
    }
    $windowCode = FocusPhoneWindow $window
    if ($windowCode -ne '') {
      $lastCode = $windowCode
      continue
    }
    try {
      $target.SetFocus()
      $deadline = [DateTime]::UtcNow.AddMilliseconds($KeyboardFocusTimeoutMilliseconds)
      do {
        if ($target.Current.HasKeyboardFocus) { return '' }
        Start-Sleep -Milliseconds $KeyboardFocusPollMilliseconds
      } while ([DateTime]::UtcNow -lt $deadline)
    } catch { $lastCode = 'phone_link_keyboard_focus_failed' }
    Start-Sleep -Milliseconds $FocusPollMilliseconds
  }
  return $lastCode
}

function SendVirtualKey([int]$virtualKey) {
  try {
    [CortexPhoneLinkInput]::keybd_event([byte]$virtualKey, 0, 0, [UIntPtr]::Zero)
    [CortexPhoneLinkInput]::keybd_event([byte]$virtualKey, 0, [CortexPhoneLinkInput]::KeyUp, [UIntPtr]::Zero)
    return $true
  } catch { return $false }
}

function SendPlus($window) {
  $button = FindById $window 'Button0'
  if ($null -eq $button -or !(IsVisibleEnabled $button)) { return 'phone_plus_button_unavailable' }
  $windowCode = FocusPhoneWindow $window
  if ($windowCode -ne '') { return $windowCode }
  $pressed = $false
  $status = ''
  $restoreCursor = New-Object CortexPhoneLinkInput+POINT
  $hasRestoreCursor = $false
  try {
    $rectangle = $button.Current.BoundingRectangle
    if ($rectangle.Width -le 0 -or $rectangle.Height -le 0) {
      return 'phone_plus_button_unavailable'
    }
    $x = [int][Math]::Round($rectangle.X + ($rectangle.Width / 2))
    $y = [int][Math]::Round($rectangle.Y + ($rectangle.Height / 2))
    $hasRestoreCursor = [CortexPhoneLinkInput]::GetCursorPos([ref]$restoreCursor)
    if (![CortexPhoneLinkInput]::SetCursorPos($x, $y)) {
      $status = 'phone_plus_pointer_failed'
    } else {
      [CortexPhoneLinkInput]::mouse_event(
        [CortexPhoneLinkInput]::MouseLeftDown, 0, 0, 0, [UIntPtr]::Zero)
      $pressed = $true
      Start-Sleep -Milliseconds $PlusHoldMilliseconds
    }
  } catch { $status = 'phone_plus_pointer_failed' }
  finally {
    if ($pressed) {
      try {
        [CortexPhoneLinkInput]::mouse_event(
          [CortexPhoneLinkInput]::MouseLeftUp, 0, 0, 0, [UIntPtr]::Zero)
      } catch { $status = 'phone_plus_pointer_failed' }
    }
    if ($hasRestoreCursor) {
      try { [void][CortexPhoneLinkInput]::SetCursorPos($restoreCursor.X, $restoreCursor.Y) } catch { }
    }
  }
  return $status
}

function FindById($root, [string]$id) {
  if ($null -eq $root) { return $null }
  try {
    $condition = New-Object System.Windows.Automation.PropertyCondition(
      [System.Windows.Automation.AutomationElement]::AutomationIdProperty, $id)
    return $root.FindFirst([System.Windows.Automation.TreeScope]::Descendants, $condition)
  } catch { return $null }
}

function FindPhoneLinkWindows() {
  $root = [System.Windows.Automation.AutomationElement]::RootElement
  $processIds = @()
  try {
    $processIds = @(
      Get-Process -Name $PhoneLinkProcessName -ErrorAction SilentlyContinue |
        ForEach-Object { [int]$_.Id }
    )
  } catch { $processIds = @() }
  try {
    $windows = $root.FindAll([System.Windows.Automation.TreeScope]::Children,
      [System.Windows.Automation.Condition]::TrueCondition)
    foreach ($window in $windows) {
      try {
        $processMatch = $processIds -contains [int]$window.Current.ProcessId
        $structuralMatch = (
          ($null -ne (FindById $window 'CallingNodeAutomationId')) -or
          ($null -ne (FindById $window 'DialPaneGrid')) -or
          ($null -ne (FindById $window 'ConnectivityCardOpenButton'))
        )
        # Phone Link can move the active call surface into a separate top-level
        # window. Process identity is fixed to the installed Phone Link host;
        # the structural fallback keeps readiness working if the process query
        # is temporarily unavailable.
        if ($processMatch -or $structuralMatch) { $window }
      } catch { }
    }
  } catch { }
}

function FindPhoneWindow() {
  $windows = @(FindPhoneLinkWindows)
  # Phone Link can keep the main dialer window open while rendering the live
  # call controls in a separate top-level PhoneExperienceHost window. Prefer
  # that exact live-call surface so hangup targets EndCallButton instead of the
  # main window's ConnectivityCardOpenButton.
  foreach ($window in $windows) {
    if ($null -ne (FindEndCall $window)) { return $window }
  }
  foreach ($window in $windows) {
    if ($null -ne (FindById $window 'CallingNodeAutomationId')) { return $window }
    if ($null -ne (FindById $window 'DialPaneGrid')) { return $window }
    if ($null -ne (FindById $window 'ConnectivityCardOpenButton')) { return $window }
  }
  # If the main surface is replaced during a call, retain the exact Phone Link
  # process boundary and accept only a window exposing the reviewed call
  # controls. This never searches arbitrary desktop windows.
  foreach ($window in $windows) {
    if ($null -ne (FindEndCall $window) -or $null -ne (FindDuration $window)) { return $window }
  }
  return $null
}

function HasDialerView($window) {
  return $null -ne (FindById $window 'DialPaneGrid') -and
    $null -ne (FindById $window 'ButtonCall') -and
    $null -ne (FindById $window 'AccumulatorTextBlock')
}

function SelectCallsTab($window) {
  if (HasDialerView $window) { return $true }
  $callsTab = FindById $window 'CallingNodeAutomationId'
  if ($null -eq $callsTab -or !(IsVisibleEnabled $callsTab)) { return $false }
  try {
    # CallingNodeAutomationId is the reviewed fixed Calls NavigationViewItem.
    # Selection changes only the Phone Link view; it never invokes a call.
    $selection = $callsTab.GetCurrentPattern(
      [System.Windows.Automation.SelectionItemPattern]::Pattern)
    $selection.Select()
  } catch { return $false }
  $deadline = [DateTime]::UtcNow.AddMilliseconds($DialerViewPollTimeoutMilliseconds)
  do {
    if (HasDialerView $window) { return $true }
    Start-Sleep -Milliseconds $DialerViewPollMilliseconds
  } while ([DateTime]::UtcNow -lt $deadline)
  return (HasDialerView $window)
}

function EnsurePhoneWindow() {
  $window = FindPhoneWindow
  if ($null -ne $window) {
    [void](SelectCallsTab $window)
    return $window
  }
  try { Start-Process -FilePath 'explorer.exe' -ArgumentList ('shell:AppsFolder\' + $AppId) -WindowStyle Normal | Out-Null } catch { return $null }
  $deadline = [DateTime]::UtcNow.AddSeconds(8)
  while ([DateTime]::UtcNow -lt $deadline) {
    Start-Sleep -Milliseconds 250
    $window = FindPhoneWindow
    if ($null -ne $window) {
      [void](SelectCallsTab $window)
      return $window
    }
  }
  return $null
}

function FindEndCall($window) {
  foreach ($id in $EndCallAutomationIds) {
    $element = FindById $window $id
    if ($null -ne $element -and (IsVisibleEnabled $element)) { return $element }
  }
  # The fallback is still fixed and semantic: it accepts only the reviewed
  # exact English labels, never a caller-supplied text pattern.
  try {
    $condition = New-Object System.Windows.Automation.PropertyCondition(
      [System.Windows.Automation.AutomationElement]::ControlTypeProperty,
      [System.Windows.Automation.ControlType]::Button)
    $buttons = $window.FindAll([System.Windows.Automation.TreeScope]::Descendants, $condition)
    foreach ($button in $buttons) {
      $name = NameOf $button
      if ((IsVisibleEnabled $button) -and $name -match '^(End call|End Call|Hang up)$') { return $button }
    }
  } catch { }
  return $null
}

function FindDuration($window) {
  foreach ($id in $DurationAutomationIds) {
    $element = FindById $window $id
    if ($null -ne $element -and (IsVisibleEnabled $element)) { return (NameOf $element) }
  }
  # Keep the fallback narrowly scoped: only visible Text controls whose exact
  # name is an elapsed-time shape are eligible, and CurrentCallState still
  # requires the reviewed End control in the same Phone Link window.
  try {
    $condition = New-Object System.Windows.Automation.PropertyCondition(
      [System.Windows.Automation.AutomationElement]::ControlTypeProperty,
      [System.Windows.Automation.ControlType]::Text)
    $texts = $window.FindAll([System.Windows.Automation.TreeScope]::Descendants, $condition)
    foreach ($text in $texts) {
      $name = NameOf $text
      if ((IsVisibleEnabled $text) -and $name -match '^\s*\d{1,3}:\d{2}\s*$') { return $name }
    }
  } catch { }
  return ''
}

$PhoneCallManagerType = [type]::GetType(
  'Windows.ApplicationModel.Calls.PhoneCallManager, Windows, ContentType=WindowsRuntime')
$PhoneCallStoreType = [type]::GetType(
  'Windows.ApplicationModel.Calls.PhoneCallStore, Windows, ContentType=WindowsRuntime')
$PhoneLineType = [type]::GetType(
  'Windows.ApplicationModel.Calls.PhoneLine, Windows, ContentType=WindowsRuntime')
$PhoneCallOperationStatusType = [type]::GetType(
  'Windows.ApplicationModel.Calls.PhoneCallOperationStatus, Windows, ContentType=WindowsRuntime')
$InboundPhoneCall = $null
$WinRtAsTaskMethod = [System.WindowsRuntimeSystemExtensions].GetMethods() |
  Where-Object {
    $_.Name -eq 'AsTask' -and $_.IsGenericMethodDefinition -and
    $_.GetParameters().Count -eq 1 -and
    $_.GetParameters()[0].ParameterType.Name -like 'IAsyncOperation*'
  } | Select-Object -First 1

function AwaitWinRt($operation, [Type]$resultType) {
  if ($null -eq $operation -or $null -eq $resultType -or $null -eq $WinRtAsTaskMethod) {
    throw 'phone_call_api_unavailable'
  }
  return $WinRtAsTaskMethod.MakeGenericMethod($resultType).Invoke(
    $null, @($operation)).GetAwaiter().GetResult()
}

function GetDefaultBluetoothPhoneLine() {
  if ($null -eq $PhoneCallManagerType -or $null -eq $PhoneCallStoreType -or
    $null -eq $PhoneLineType -or $null -eq $PhoneCallOperationStatusType -or
    $null -eq $WinRtAsTaskMethod) {
    throw 'phone_call_api_unavailable'
  }
  $store = AwaitWinRt ($PhoneCallManagerType::RequestStoreAsync()) $PhoneCallStoreType
  if ($null -eq $store) { throw 'phone_call_store_unavailable' }
  $lineId = AwaitWinRt ($store.GetDefaultLineAsync()) ([Guid])
  $line = AwaitWinRt ($PhoneLineType::FromIdAsync($lineId)) $PhoneLineType
  if ($null -eq $line -or [string]$line.Transport -ne 'Bluetooth' -or
    [string]::IsNullOrWhiteSpace([string]$line.TransportDeviceId)) {
    throw 'phone_call_bluetooth_line_unavailable'
  }
  return $line
}

function ReadIncomingPhoneCalls($line) {
  $result = $line.GetAllActivePhoneCalls()
  if ($null -eq $result -or [string]$result.OperationStatus -ne 'Succeeded') {
    throw 'phone_call_enumeration_failed'
  }
  return @($result.AllActivePhoneCalls | Where-Object {
    $null -ne $_ -and [string]$_.Status -eq 'Incoming'
  })
}

function WaitForPhoneCallTalking($call, [int]$milliseconds = 15000) {
  $deadline = [DateTime]::UtcNow.AddMilliseconds($milliseconds)
  do {
    $status = [string]$call.Status
    if ($status -eq 'Talking' -and [bool]$PhoneCallManagerType::IsCallActive) {
      return @{ ok = $true; state = 'connected'; proof = 'windows_calls_talking' }
    }
    if ($status -eq 'Ended' -or $status -eq 'Lost') {
      return @{ ok = $false; state = 'ended'; code = 'phone_inbound_call_ended_during_answer' }
    }
    Start-Sleep -Milliseconds 100
  } while ([DateTime]::UtcNow -lt $deadline)
  return @{ ok = $false; state = 'unknown'; code = 'phone_inbound_connection_unverified' }
}

function ProbeInbound() {
  try {
    $line = GetDefaultBluetoothPhoneLine
    [void](ReadIncomingPhoneCalls $line)
    return @{ ok = $true; state = if ([bool]$PhoneCallManagerType::IsCallIncoming) { 'ringing' } else { 'idle' } }
  } catch {
    return @{ ok = $false; code = 'phone_inbound_call_api_unavailable' }
  }
}

function ObserveInboundCall() {
  $call = $script:InboundPhoneCall
  if ($null -eq $call) {
    return @{ ok = $false; state = 'unknown'; code = 'phone_inbound_call_object_unavailable' }
  }
  try {
    $status = [string]$call.Status
    $managerActive = [bool]$PhoneCallManagerType::IsCallActive
    if ($status -eq 'Talking' -or $status -eq 'Held' -or $managerActive) {
      return @{ ok = $true; state = 'connected'; proof = 'windows_call_object_active' }
    }
    if ($status -eq 'Ended' -or $status -eq 'Lost') {
      $script:InboundPhoneCall = $null
      return @{ ok = $true; state = 'ended' }
    }
    return @{ ok = $false; state = 'unknown'; code = 'phone_inbound_call_state_unverified' }
  } catch {
    return @{ ok = $false; state = 'unknown'; code = 'phone_inbound_call_state_unverified' }
  }
}

function WaitForInboundPhoneCallEnded($call, [int]$milliseconds = 15000) {
  $deadline = [DateTime]::UtcNow.AddMilliseconds($milliseconds)
  do {
    try {
      $status = [string]$call.Status
      $managerActive = [bool]$PhoneCallManagerType::IsCallActive
      if (($status -eq 'Ended' -or $status -eq 'Lost') -and !$managerActive) {
        $script:InboundPhoneCall = $null
        return @{ ok = $true; state = 'ended'; proof = 'windows_call_object_ended' }
      }
    } catch {
      return @{ ok = $false; state = 'unknown'; code = 'phone_inbound_end_unverified' }
    }
    Start-Sleep -Milliseconds 100
  } while ([DateTime]::UtcNow -lt $deadline)
  return @{ ok = $false; state = 'unknown'; code = 'phone_inbound_end_unverified' }
}

function EndInboundPhoneCall() {
  $call = $script:InboundPhoneCall
  if ($null -eq $call) {
    return @{ ok = $false; state = 'unknown'; code = 'phone_inbound_call_object_unavailable' }
  }
  try {
    $status = [string]$call.Status
    if (($status -eq 'Ended' -or $status -eq 'Lost') -and ![bool]$PhoneCallManagerType::IsCallActive) {
      $script:InboundPhoneCall = $null
      return @{ ok = $true; state = 'ended'; proof = 'windows_call_object_ended' }
    }
    # End the same Windows Calls object that AnswerInbound accepted. Phone
    # Link's visible End control can disappear even while the handset call is
    # still live, so UI-idle is never sufficient proof for this inbound path.
    $operationStatus = AwaitWinRt ($call.EndAsync()) $PhoneCallOperationStatusType
    if ([string]$operationStatus -ne 'Succeeded') {
      return @{ ok = $false; state = 'unknown'; code = 'phone_inbound_end_operation_failed' }
    }
    return WaitForInboundPhoneCallEnded $call
  } catch {
    return @{ ok = $false; state = 'unknown'; code = 'phone_inbound_end_operation_failed' }
  }
}

function ReadAccumulator($window) {
  $element = FindById $window 'AccumulatorTextBlock'
  if ($null -eq $element) { return $null }
  return (NameOf $element) -replace '[^+0-9]', ''
}

function WaitForAccumulator($window, [string]$expected, [int]$milliseconds = $AccumulatorPollTimeoutMilliseconds) {
  $deadline = [DateTime]::UtcNow.AddMilliseconds($milliseconds)
  do {
    $value = ReadAccumulator $window
    if ($null -ne $value -and $value -eq $expected) { return $true }
    Start-Sleep -Milliseconds $AccumulatorPollMilliseconds
  } while ([DateTime]::UtcNow -lt $deadline)
  $value = ReadAccumulator $window
  return ($null -ne $value -and $value -eq $expected)
}

function ClearAccumulator($window) {
  $accumulator = ReadAccumulator $window
  if ($null -eq $accumulator) { return 'phone_accumulator_unavailable' }
  for ($index = 0; $index -lt $MaxAccumulatorClears; $index++) {
    if ($accumulator.Length -eq 0) { return '' }
    $button = FindById $window 'ButtonBackspace'
    $focusTarget = FindById $window 'Button1'
    if ($null -eq $button -or !(IsVisibleEnabled $button) -or $null -eq $focusTarget) {
      return 'phone_accumulator_clear_failed'
    }
    $focusCode = FocusKeyboardControl $window $focusTarget
    if ($focusCode -ne '') { return $focusCode }
    if (!(SendVirtualKey $VirtualKeyBackspace)) { return 'phone_key_input_failed' }
    $previousLength = $accumulator.Length
    $deadline = [DateTime]::UtcNow.AddMilliseconds($AccumulatorPollTimeoutMilliseconds)
    $changed = $false
    while ([DateTime]::UtcNow -lt $deadline) {
      $next = ReadAccumulator $window
      if ($null -eq $next) { return 'phone_accumulator_unavailable' }
      if ($next.Length -lt $previousLength) {
        $accumulator = $next
        $changed = $true
        break
      }
      Start-Sleep -Milliseconds $AccumulatorPollMilliseconds
    }
    if (!$changed) { return 'phone_accumulator_clear_timeout' }
  }
  return 'phone_accumulator_not_empty'
}

function CurrentCallState() {
  $windows = @(FindPhoneLinkWindows)
  $sawEnd = $false
  foreach ($window in $windows) {
    $end = FindEndCall $window
    if ($null -eq $end) { continue }
    $sawEnd = $true
    $duration = FindDuration $window
    if ($duration -match '^\s*\d{1,3}:\d{2}\s*$') {
      return @{ state = 'connected'; proof = 'end_control_and_duration' }
    }
  }
  if ($sawEnd) { return @{ state = 'ringing'; proof = 'end_control_only' } }
  return @{ state = 'idle'; proof = 'none' }
}

function CurrentState($window) {
  return ([string](CurrentCallState).state)
}

function Probe() {
  $window = EnsurePhoneWindow
  if ($null -eq $window) { return @{ ok = $false; code = 'phone_link_window_unavailable' } }
  $keypad = $null -ne (FindById $window 'DialPaneGrid') -and $null -ne (FindById $window 'ButtonCall')
  $accumulatorValue = ReadAccumulator $window
  $accumulator = $null -ne $accumulatorValue
  $accumulatorEmpty = $accumulator -and $accumulatorValue.Length -eq 0
  $digits = $true
  foreach ($id in $DigitIds) { if ($null -eq (FindById $window $id)) { $digits = $false } }
  $connectedCard = $false
  $card = FindById $window 'ConnectivityCardOpenButton'
  if ($null -ne $card) { $connectedCard = (NameOf $card) -match '(?i)connected' }
  $state = CurrentState $window
  $ok = $keypad -and $accumulator -and $digits -and $connectedCard
  $code = if (!$accumulator) { 'phone_accumulator_unavailable' }
    elseif (!$keypad) { 'phone_keypad_unavailable' }
    elseif (!$digits) { 'phone_keypad_digit_unavailable' }
    elseif (!$connectedCard) { 'phone_link_not_connected' }
    else { 'phone_link_probe_failed' }
  if (!$ok) {
    return @{
      ok = $false
      code = $code
      keypad = $keypad -and $accumulator -and $digits
      connectedCard = $connectedCard
      accumulatorEmpty = $accumulatorEmpty
      currentCall = if ($state -eq 'idle') { 'idle' } else { 'busy' }
      state = $state
    }
  }
  return @{
    ok = $true
    keypad = $keypad -and $accumulator -and $digits
    connectedCard = $connectedCard
    accumulatorEmpty = $accumulatorEmpty
    currentCall = if ($state -eq 'idle') { 'idle' } else { 'busy' }
    state = $state
  }
}

function Dial([string]$phone) {
  if ($phone -notmatch '^\+[1-9][0-9]{7,14}$') { return @{ ok = $false; code = 'phone_target_invalid' } }
  $window = EnsurePhoneWindow
  if ($null -eq $window) { return @{ ok = $false; code = 'phone_link_window_unavailable' } }
  if ((CurrentState $window) -ne 'idle') { return @{ ok = $false; code = 'current_call_busy' } }
  $clearCode = ClearAccumulator $window
  if ($clearCode -ne '') { return @{ ok = $false; code = $clearCode; state = 'idle' } }
  $expected = ''
  if ($phone.StartsWith('+')) {
    $plusCode = SendPlus $window
    if ($plusCode -ne '') { return @{ ok = $false; code = $plusCode; state = 'idle' } }
    $expected = '+'
    if (!(WaitForAccumulator $window $expected)) {
      return @{ ok = $false; code = 'phone_plus_update_timeout'; state = 'idle' }
    }
  }
  foreach ($digit in ($phone -replace '[^0-9]', '').ToCharArray()) {
    $button = FindById $window ('Button' + [string]$digit)
    if ($null -eq $button -or !(IsVisibleEnabled $button)) { return @{ ok = $false; code = 'phone_keypad_digit_failed'; state = 'idle' } }
    $focusCode = FocusKeyboardControl $window $button
    if ($focusCode -ne '') { return @{ ok = $false; code = $focusCode; state = 'idle' } }
    $virtualKey = $VirtualKeyByDigit[[string]$digit]
    if ($null -eq $virtualKey -or !(SendVirtualKey $virtualKey)) { return @{ ok = $false; code = 'phone_key_input_failed'; state = 'idle' } }
    $expected += [string]$digit
    if (!(WaitForAccumulator $window $expected)) { return @{ ok = $false; code = 'phone_accumulator_update_timeout'; state = 'idle' } }
  }
  $entered = ReadAccumulator $window
  if ($entered -ne $phone) { return @{ ok = $false; code = 'phone_accumulator_mismatch'; state = 'idle' } }
  $callButton = FindById $window 'ButtonCall'
  if ($null -eq $callButton -or !(IsVisibleEnabled $callButton)) { return @{ ok = $false; code = 'phone_call_button_failed'; state = 'idle' } }
  $focusCode = FocusKeyboardControl $window $callButton
  if ($focusCode -ne '' -or !(SendVirtualKey $VirtualKeySpace)) { return @{ ok = $false; code = 'phone_call_button_failed'; state = 'idle' } }
  return @{ ok = $true; state = 'dialing' }
}

function Monitor([int]$milliseconds, [bool]$waitForEnd) {
  $window = FindPhoneWindow
  if ($null -eq $window) { return @{ ok = $false; code = 'phone_link_window_unavailable' } }
  $deadline = [DateTime]::UtcNow.AddMilliseconds($milliseconds)
  $sawCall = $false
  $idleSince = $null
  $lastState = 'unknown'
  $lastProof = 'none'
  while ([DateTime]::UtcNow -lt $deadline) {
    $windows = @(FindPhoneLinkWindows)
    if ($windows.Count -eq 0) { return @{ ok = $false; code = 'phone_link_window_unavailable'; state = $lastState; proof = $lastProof } }
    $observation = CurrentCallState
    $state = [string]$observation.state
    $lastProof = [string]$observation.proof
    $lastState = $state
    if (!$waitForEnd -and $state -eq 'connected') { return @{ ok = $true; state = 'connected'; proof = $lastProof } }
    if (!$waitForEnd -and $state -eq 'idle' -and $sawCall) {
      if ($null -eq $idleSince) { $idleSince = [DateTime]::UtcNow }
      elseif (([DateTime]::UtcNow - $idleSince).TotalMilliseconds -ge 3000) { return @{ ok = $true; state = 'ended' } }
    } elseif (!$waitForEnd -and $state -ne 'idle') {
      $sawCall = $true; $idleSince = $null
    }
    if ($waitForEnd) {
      if ($state -eq 'idle') {
        if ($null -eq $idleSince) { $idleSince = [DateTime]::UtcNow }
        elseif (([DateTime]::UtcNow - $idleSince).TotalMilliseconds -ge 3000) { return @{ ok = $true; state = 'ended' } }
      } else { $idleSince = $null }
    }
    Start-Sleep -Milliseconds 500
  }
  return @{ ok = $false; code = if ($waitForEnd) { 'phone_end_timeout' } else { 'phone_connection_timeout' }; state = $lastState; proof = $lastProof }
}

function ReconcileIdle() { return Monitor 9000 $true }

function Hangup() {
  if ($null -ne $script:InboundPhoneCall) {
    return EndInboundPhoneCall
  }
  $window = FindPhoneWindow
  if ($null -eq $window) { return @{ ok = $false; code = 'phone_link_window_unavailable' } }
  $end = FindEndCall $window
  if ($null -eq $end) {
    if ((CurrentState $window) -eq 'idle') { return @{ ok = $true; state = 'ended' } }
    return @{ ok = $false; code = 'phone_end_call_control_unavailable' }
  }
  $focusCode = FocusKeyboardControl $window $end
  if ($focusCode -ne '' -or !(SendVirtualKey $VirtualKeySpace)) { return @{ ok = $false; code = 'phone_end_call_invoke_failed' } }
  return Monitor 25000 $true
}

function AnswerInbound() {
  $script:InboundPhoneCall = $null
  try {
    if ($null -eq $PhoneCallManagerType -or ![bool]$PhoneCallManagerType::IsCallIncoming) {
      return @{ ok = $false; code = 'phone_inbound_answer_action_unavailable' }
    }
    $line = GetDefaultBluetoothPhoneLine
    $calls = @(ReadIncomingPhoneCalls $line)
    if ($calls.Count -ne 1) {
      return @{ ok = $false; code = if ($calls.Count -gt 1) { 'phone_inbound_calls_ambiguous' } else { 'phone_inbound_answer_action_unavailable' } }
    }
    # This is the same Windows Calls contract used by Phone Link's installed
    # PhoneCall shim. Keep the call object and its identifiers inside this
    # fixed child; only the allowlisted operation result crosses back to Node.
    $operationStatus = AwaitWinRt ($calls[0].AcceptIncomingAsync()) $PhoneCallOperationStatusType
    if ([string]$operationStatus -ne 'Succeeded') {
      return @{ ok = $false; code = 'phone_inbound_answer_operation_failed' }
    }
  } catch {
    return @{ ok = $false; code = 'phone_inbound_answer_operation_failed' }
  }
  $connected = WaitForPhoneCallTalking $calls[0]
  if ($connected.ok -and [string]$connected.state -eq 'connected') {
    $script:InboundPhoneCall = $calls[0]
  }
  return $connected
}

while (($line = [Console]::In.ReadLine()) -ne $null) {
  try {
    $request = $line | ConvertFrom-Json
    switch ([string]$request.command) {
      'probe' { Emit (Probe); continue }
      'probe_inbound' { Emit (ProbeInbound); continue }
      'observe_inbound' { Emit (ObserveInboundCall); continue }
      'dial' { Emit (Dial ([string]$request.phone)); continue }
      'answer_inbound' { Emit (AnswerInbound); continue }
      'monitor' { Emit (Monitor 85000 $false); continue }
      'monitor_end' { Emit (Monitor 145000 $true); continue }
      'reconcile_idle' { Emit (ReconcileIdle); continue }
      'hangup' { Emit (Hangup); continue }
      default { Fail 'windows_phone_automation_invalid' }
    }
  } catch { Fail 'windows_phone_automation_failed' }
}
`;

function encodePowerShell(source) {
  // Keep the fixed program out of Windows' 32,767-character command line.
  // The compressed payload is process-local child input, and the tiny
  // bootstrap clears it before evaluating the reviewed source.
  const compressed = gzipSync(Buffer.from(source, 'utf16le')).toString('base64');
  const bootstrap = [
    `$compressedText = [Environment]::GetEnvironmentVariable('${WINDOWS_PHONE_LINK_SCRIPT_ENV}', 'Process')`,
    "if ([string]::IsNullOrWhiteSpace($compressedText)) { throw 'phone_link_automation_payload_missing' }",
    '$compressed = [Convert]::FromBase64String($compressedText)',
    `[Environment]::SetEnvironmentVariable('${WINDOWS_PHONE_LINK_SCRIPT_ENV}', $null, 'Process')`,
    '$inputStream = New-Object System.IO.MemoryStream(,$compressed)',
    '$gzip = New-Object System.IO.Compression.GZipStream($inputStream, [System.IO.Compression.CompressionMode]::Decompress)',
    '$reader = New-Object System.IO.StreamReader($gzip, [System.Text.Encoding]::Unicode)',
    'Invoke-Expression $reader.ReadToEnd()',
  ].join('; ');
  return {
    encoded: Buffer.from(bootstrap, 'utf16le').toString('base64'),
    compressed,
  };
}

function createWindowsPhoneAutomationRunner({
  spawn = spawnDefault,
  executable = 'powershell.exe',
  platform = process.platform,
  sourceEnv = process.env,
  now = Date.now,
  logPath = null,
  fs = require('node:fs'),
  commandRunner = null,
} = {}) {
  if (typeof spawn !== 'function' || executable !== 'powershell.exe' || !sourceEnv || typeof sourceEnv !== 'object'
    || typeof now !== 'function' || typeof fs?.appendFileSync !== 'function'
    || (commandRunner !== null && typeof commandRunner !== 'function')) {
    throw new TypeError('The Windows Phone Link automation dependencies are invalid.');
  }

  let child = null;
  let stdout = '';
  let inFlight = null;
  let queue = Promise.resolve();

  const log = (entry) => {
    if (typeof logPath !== 'string' || !logPath) return;
    try {
      fs.appendFileSync(logPath, `${JSON.stringify({ at: new Date().toISOString(), ...entry })}\n`, { encoding: 'utf8', mode: 0o600 });
    } catch { /* diagnostics never affect call state */ }
  };

  function killChild() {
    const current = child;
    child = null;
    stdout = '';
    try { current?.kill(); } catch { /* already gone */ }
  }

  function ensureChild() {
    if (child) return child;
    const { encoded, compressed } = encodePowerShell(WINDOWS_PHONE_LINK_AUTOMATION_SCRIPT);
    let spawnedChild;
    try {
      spawnedChild = spawn(executable, [
        '-NoLogo', '-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass',
        // `CREATE_NO_WINDOW` (Node's windowsHide=true) prevents this child from
        // activating the Phone Link UWP window under Windows foreground-lock
        // rules. Ask PowerShell to hide its own window instead, which preserves
        // the foreground permission without exposing a console to the user.
        '-WindowStyle', 'Hidden',
        '-EncodedCommand', encoded,
      ], {
        windowsHide: false,
        stdio: ['pipe', 'pipe', 'pipe'],
        env: { ...sourceEnv, [WINDOWS_PHONE_LINK_SCRIPT_ENV]: compressed },
      });
    } catch {
      automationError('Windows Phone Link automation could not start.', 'windows_phone_automation_unavailable');
    }
    child = spawnedChild;
    spawnedChild.stdout.on('data', (chunk) => {
      if (child !== spawnedChild) return;
      stdout += String(chunk);
      if (Buffer.byteLength(stdout, 'utf8') > MAX_OUTPUT_BYTES) killChild();
    });
    spawnedChild.stderr.on('data', () => {});
    spawnedChild.once('error', () => {
      if (child !== spawnedChild) return;
      if (inFlight) {
        inFlight.logError('windows_phone_automation_unavailable');
        inFlight.finishReject(new LocalConciergeWindowsPhoneAutomationError(
          'Windows Phone Link automation failed.', 'windows_phone_automation_unavailable'));
      }
    });
    spawnedChild.once('exit', () => {
      if (child !== spawnedChild) return;
      const pending = inFlight;
      child = null;
      stdout = '';
      if (pending) {
        pending.logError('windows_phone_automation_unavailable');
        pending.finishReject(new LocalConciergeWindowsPhoneAutomationError(
          'Windows Phone Link automation failed.', 'windows_phone_automation_unavailable'));
      }
    });
    return spawnedChild;
  }

  function send(input, options = {}) {
    const request = exactRequest(input);
    const signal = exactSignal(options);
    const execute = async () => {
      if (platform !== 'win32') return { ok: false, code: 'unsupported_platform' };
      if (signal?.aborted) automationError('Windows Phone Link automation was cancelled.', 'windows_phone_automation_cancelled');
      if (commandRunner) return commandRunner(request, options);
      const process = ensureChild();
      const timeoutMs = COMMAND_TIMEOUTS[request.command];
      const startedAt = Number(now());
      return new Promise((resolve, reject) => {
        let settled = false;
        let timer = null;
        let abortListener = null;
        let onData = null;
        let diagnosticLogged = false;
        const logOutcome = (result) => {
          if (diagnosticLogged) return;
          diagnosticLogged = true;
          log(diagnosticOutcome(request.command, result, Number(now()) - startedAt));
        };
        const finish = (callback) => {
          if (settled) return;
          settled = true;
          if (timer !== null) clearTimeout(timer);
          if (signal && abortListener) signal.removeEventListener('abort', abortListener);
          if (onData) process.stdout.removeListener('data', onData);
          if (inFlight?.finishResolve === resolve || inFlight?.finishReject === reject) inFlight = null;
          callback();
        };
        const parse = () => {
          const lineEnd = stdout.indexOf('\n');
          if (lineEnd < 0) return;
          const line = stdout.slice(0, lineEnd).trim();
          stdout = stdout.slice(lineEnd + 1);
          if (!line) return parse();
          let result;
          try { result = JSON.parse(line); } catch {
            logOutcome({ ok: false, code: 'windows_phone_automation_protocol_error' });
            finish(() => reject(new LocalConciergeWindowsPhoneAutomationError(
              'Windows Phone Link automation returned invalid evidence.', 'windows_phone_automation_protocol_error')));
            killChild();
            return;
          }
          if (!result || typeof result !== 'object' || Array.isArray(result) || typeof result.ok !== 'boolean'
            || (result.ok && typeof result.state !== 'string' && request.command !== 'probe')
            || (!result.ok && typeof result.code !== 'string')) {
            logOutcome({ ok: false, code: 'windows_phone_automation_protocol_error' });
            finish(() => reject(new LocalConciergeWindowsPhoneAutomationError(
              'Windows Phone Link automation returned invalid evidence.', 'windows_phone_automation_protocol_error')));
            killChild();
            return;
          }
          logOutcome(result);
          finish(() => resolve(result));
        };
        onData = () => parse();
        process.stdout.on('data', onData);
        timer = setTimeout(() => {
          logOutcome({ ok: false, code: `windows_phone_automation_timeout_${request.command}` });
          killChild();
          finish(() => reject(new LocalConciergeWindowsPhoneAutomationError(
            'Windows Phone Link automation timed out.', `windows_phone_automation_timeout_${request.command}`)));
        }, timeoutMs);
        abortListener = () => {
          logOutcome({ ok: false, code: 'windows_phone_automation_cancelled' });
          killChild();
          finish(() => reject(new LocalConciergeWindowsPhoneAutomationError(
            'Windows Phone Link automation was cancelled.', 'windows_phone_automation_cancelled')));
        };
        if (signal) {
          signal.addEventListener('abort', abortListener, { once: true });
          if (signal.aborted) return abortListener();
        }
        inFlight = {
          finishResolve: resolve,
          finishReject: reject,
          logError: (code) => logOutcome({ ok: false, code }),
        };
        try { process.stdin.write(`${JSON.stringify(request)}\n`, 'utf8'); } catch {
          logOutcome({ ok: false, code: 'windows_phone_automation_unavailable' });
          finish(() => reject(new LocalConciergeWindowsPhoneAutomationError(
            'Windows Phone Link automation failed.', 'windows_phone_automation_unavailable')));
        }
      });
    };
    const result = queue.then(execute, execute);
    queue = result.then(() => undefined, () => undefined);
    return result;
  }

  return Object.freeze({
    probe: () => send({ command: 'probe' }),
    probeInbound: () => send({ command: 'probe_inbound' }),
    observeInbound: () => send({ command: 'observe_inbound' }),
    dial: (phone, options = {}) => send({ command: 'dial', phone }, options),
    answerInbound: (options = {}) => send({ command: 'answer_inbound' }, options),
    monitor: (options = {}) => send({ command: 'monitor' }, options),
    monitorEnd: (options = {}) => send({ command: 'monitor_end' }, options),
    reconcileIdle: () => send({ command: 'reconcile_idle' }),
    hangup: () => send({ command: 'hangup' }),
    dispose: async () => {
      queue = queue.then(() => { killChild(); });
      await queue;
      killChild();
    },
  });
}

module.exports = {
  WINDOWS_PHONE_LINK_APP_ID,
  WINDOWS_PHONE_LINK_AUTOMATION_BUILD,
  WINDOWS_PHONE_LINK_OS_BUILD,
  WINDOWS_PHONE_LINK_AUTOMATION_SCRIPT,
  COMMAND_TIMEOUTS,
  LocalConciergeWindowsPhoneAutomationError,
  createWindowsPhoneAutomationRunner,
};
