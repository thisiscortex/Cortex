'use strict';

const { spawn: spawnDefault } = require('node:child_process');
const { gzipSync } = require('node:zlib');

const MAX_OUTPUT_BYTES = 16 * 1024;
const WATCHER_BUILD = 'phone-link-inbound-watcher-v6';

const WINDOWS_INBOUND_WATCHER_SCRIPT = String.raw`
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName UIAutomationClient
Add-Type -AssemblyName UIAutomationTypes
try { Add-Type -AssemblyName System.Runtime.WindowsRuntime } catch { }
Add-Type @'
using System;
using System.Collections.Generic;
using System.Runtime.InteropServices;
public static class CortexInboundNotificationWindows {
  private delegate bool EnumWindowsCallback(IntPtr hWnd, IntPtr state);
  [DllImport("user32.dll")] private static extern bool EnumWindows(EnumWindowsCallback callback, IntPtr state);
  [DllImport("user32.dll")] private static extern uint GetWindowThreadProcessId(IntPtr hWnd, out uint processId);
  public static IntPtr[] ForProcessIds(int[] processIds) {
    var wanted = new HashSet<uint>();
    foreach (var processId in processIds) { if (processId > 0) wanted.Add((uint)processId); }
    var handles = new List<IntPtr>();
    EnumWindows((handle, state) => {
      uint processId;
      GetWindowThreadProcessId(handle, out processId);
      if (wanted.Contains(processId)) handles.Add(handle);
      return true;
    }, IntPtr.Zero);
    return handles.ToArray();
  }
}
'@
$PhoneLinkProcessName = 'PhoneExperienceHost'
$NotificationHostProcessNames = @('ShellExperienceHost', 'ShellHost', 'explorer', 'PhoneExperienceHost')
$IncomingAppName = 'Calls'
$IncomingTitle = 'Incoming Call'
$IncomingSource = 'via Phone Link'
$IncomingAnswerName = 'Accept on PC'
$IncomingMessageName = 'Message'
$IncomingDeclineName = 'Decline'
$MaxRawTraversalNodes = 1024
$MaxRawTraversalDepth = 24
$MaxRawAncestorDepth = 24
$PhoneLinkPackageFamilyName = 'Microsoft.YourPhone_8wekyb3d8bbwe'
$IncomingNotificationMaxAgeSeconds = 120
$UserNotificationListener = $null
$UserNotificationAsTaskMethod = $null
$UserNotificationResultType = $null
$UserNotificationToastKind = $null
$PhoneCallManagerType = [type]::GetType(
  'Windows.ApplicationModel.Calls.PhoneCallManager, Windows, ContentType=WindowsRuntime')
$PhoneCallStoreType = [type]::GetType(
  'Windows.ApplicationModel.Calls.PhoneCallStore, Windows, ContentType=WindowsRuntime')
$PhoneLineType = [type]::GetType(
  'Windows.ApplicationModel.Calls.PhoneLine, Windows, ContentType=WindowsRuntime')
$WinRtAsTaskMethod = [System.WindowsRuntimeSystemExtensions].GetMethods() |
  Where-Object {
    $_.Name -eq 'AsTask' -and $_.IsGenericMethodDefinition -and
    $_.GetParameters().Count -eq 1 -and
    $_.GetParameters()[0].ParameterType.Name -like 'IAsyncOperation*'
  } | Select-Object -First 1
$WindowsPhoneLine = $null
$EndIds = @('EndCallButton', 'EndCallButtonAutomationId', 'ButtonEndCall')
$DurationIds = @('CallDuration', 'CallDurationText', 'CallTimer', 'ElapsedTime')

try {
  $listenerType = [type]::GetType('Windows.UI.Notifications.Management.UserNotificationListener, Windows, ContentType=WindowsRuntime')
  $notificationKindsType = [type]::GetType('Windows.UI.Notifications.NotificationKinds, Windows, ContentType=WindowsRuntime')
  $notificationResultTypeName = ('System.Collections.Generic.IReadOnlyList' + [char]96 + '1[[Windows.UI.Notifications.UserNotification, Windows, ContentType=WindowsRuntime]]')
  $UserNotificationResultType = [type]::GetType($notificationResultTypeName)
  $UserNotificationAsTaskMethod = [System.WindowsRuntimeSystemExtensions].GetMethods() |
    Where-Object {
      $_.Name -eq 'AsTask' -and $_.IsGenericMethodDefinition -and
      $_.GetParameters().Count -eq 1 -and
      $_.GetParameters()[0].ParameterType.Name -like 'IAsyncOperation*'
    } | Select-Object -First 1
  if ($null -ne $listenerType -and $null -ne $notificationKindsType -and
    $null -ne $UserNotificationResultType -and $null -ne $UserNotificationAsTaskMethod) {
    $UserNotificationListener = $listenerType::Current
    $UserNotificationToastKind = [Enum]::Parse($notificationKindsType, 'Toast')
  }
} catch {
  $UserNotificationListener = $null
  $UserNotificationAsTaskMethod = $null
  $UserNotificationResultType = $null
  $UserNotificationToastKind = $null
}

function Emit([string]$state, [int]$sequence, [string]$code = '') {
  $value = @{ event = 'observation'; state = $state; sequence = $sequence }
  if ($code) { $value.code = $code }
  [Console]::Out.WriteLine(($value | ConvertTo-Json -Compress))
  [Console]::Out.Flush()
}
function FindById($root, [string]$id) {
  try {
    $condition = New-Object System.Windows.Automation.PropertyCondition(
      [System.Windows.Automation.AutomationElement]::AutomationIdProperty, $id)
    return $root.FindFirst([System.Windows.Automation.TreeScope]::Descendants, $condition)
  } catch { return $null }
}
function VisibleEnabled($element) {
  try { return $null -ne $element -and !$element.Current.IsOffscreen -and $element.Current.IsEnabled } catch { return $false }
}
function Visible($element) {
  try { return $null -ne $element -and !$element.Current.IsOffscreen } catch { return $false }
}
function NormalizedName($element) {
  try { return (([string]$element.Current.Name) -replace '\s+', ' ').Trim() } catch { return '' }
}
function HasAny($window, [string[]]$ids) {
  foreach ($id in $ids) { if (VisibleEnabled (FindById $window $id)) { return $true } }
  return $false
}
function RawDescendants($root) {
  if ($null -eq $root) { return @() }
  $walker = [System.Windows.Automation.TreeWalker]::RawViewWalker
  $elements = New-Object System.Collections.ArrayList
  $depths = New-Object System.Collections.ArrayList
  try {
    $child = $walker.GetFirstChild($root)
    while ($null -ne $child -and $elements.Count -lt $MaxRawTraversalNodes) {
      [void]$elements.Add($child)
      [void]$depths.Add(1)
      $child = $walker.GetNextSibling($child)
    }
    for ($index = 0; $index -lt $elements.Count -and $elements.Count -lt $MaxRawTraversalNodes; $index += 1) {
      if ([int]$depths[$index] -ge $MaxRawTraversalDepth) { continue }
      try {
        $child = $walker.GetFirstChild($elements[$index])
        while ($null -ne $child -and $elements.Count -lt $MaxRawTraversalNodes) {
          [void]$elements.Add($child)
          [void]$depths.Add(([int]$depths[$index] + 1))
          $child = $walker.GetNextSibling($child)
        }
      } catch { }
    }
  } catch { }
  return @($elements)
}
function RawSubtree($root) {
  if ($null -eq $root) { return @() }
  return @($root) + @(RawDescendants $root)
}
function SupportsInvoke($element) {
  try {
    $pattern = $null
    return (VisibleEnabled $element) -and
      $element.TryGetCurrentPattern([System.Windows.Automation.InvokePattern]::Pattern, [ref]$pattern) -and
      $null -ne $pattern
  } catch { return $false }
}
function FindExactVisibleAction($root, [string]$name) {
  $matches = @()
  foreach ($element in @(RawSubtree $root)) {
    if ((NormalizedName $element) -eq $name -and (SupportsInvoke $element)) { $matches += $element }
  }
  if ($matches.Count -eq 1) { return $matches[0] }
  return $null
}
function HasExactVisibleName($root, [string]$name) {
  foreach ($element in @(RawSubtree $root)) {
    if ((Visible $element) -and (NormalizedName $element) -eq $name) { return $true }
  }
  return $false
}
function HasIncomingCallNotificationText($notification) {
  try {
    foreach ($binding in @($notification.Notification.Visual.Bindings)) {
      foreach ($textElement in @($binding.GetTextElements())) {
        $text = (([string]$textElement.Text) -replace '\s+', ' ').Trim()
        if ($text -eq $IncomingTitle) { return $true }
      }
    }
  } catch { }
  return $false
}
function HasIncomingCallNotification() {
  if ($null -eq $UserNotificationListener -or $null -eq $UserNotificationAsTaskMethod -or
    $null -eq $UserNotificationResultType -or $null -eq $UserNotificationToastKind) { return $false }
  try {
    $operation = $UserNotificationListener.GetNotificationsAsync($UserNotificationToastKind)
    $task = $UserNotificationAsTaskMethod.MakeGenericMethod($UserNotificationResultType).Invoke($null, @($operation))
    $notifications = $task.GetAwaiter().GetResult()
    $cutoff = [DateTimeOffset]::Now.AddSeconds(-$IncomingNotificationMaxAgeSeconds)
    foreach ($notification in @($notifications)) {
      if ([string]$notification.AppInfo.PackageFamilyName -ne $PhoneLinkPackageFamilyName) { continue }
      if ([DateTimeOffset]$notification.CreationTime -lt $cutoff) { continue }
      if (HasIncomingCallNotificationText $notification) { return $true }
    }
  } catch { }
  return $false
}
function AwaitWinRt($operation, [Type]$resultType) {
  if ($null -eq $operation -or $null -eq $resultType -or $null -eq $WinRtAsTaskMethod) {
    throw 'phone_call_api_unavailable'
  }
  return $WinRtAsTaskMethod.MakeGenericMethod($resultType).Invoke(
    $null, @($operation)).GetAwaiter().GetResult()
}
function GetWindowsPhoneLine() {
  if ($null -ne $WindowsPhoneLine) { return $WindowsPhoneLine }
  if ($null -eq $PhoneCallManagerType -or $null -eq $PhoneCallStoreType -or
    $null -eq $PhoneLineType -or $null -eq $WinRtAsTaskMethod) {
    throw 'phone_call_api_unavailable'
  }
  $store = AwaitWinRt ($PhoneCallManagerType::RequestStoreAsync()) $PhoneCallStoreType
  $lineId = AwaitWinRt ($store.GetDefaultLineAsync()) ([Guid])
  $line = AwaitWinRt ($PhoneLineType::FromIdAsync($lineId)) $PhoneLineType
  if ($null -eq $line -or [string]$line.Transport -ne 'Bluetooth' -or
    [string]::IsNullOrWhiteSpace([string]$line.TransportDeviceId)) {
    throw 'phone_call_bluetooth_line_unavailable'
  }
  $script:WindowsPhoneLine = $line
  return $line
}
function WindowsCallActivity() {
  try {
    $line = GetWindowsPhoneLine
    $result = $line.GetAllActivePhoneCalls()
    if ($null -eq $result -or [string]$result.OperationStatus -ne 'Succeeded') {
      $script:WindowsPhoneLine = $null
      return @{ ok = $false }
    }
    $incoming = 0
    foreach ($call in @($result.AllActivePhoneCalls)) {
      if ($null -eq $call) { continue }
      $status = [string]$call.Status
      if ($status -eq 'Talking' -or $status -eq 'Held' -or $status -eq 'Dialing') {
        return @{ ok = $true; state = 'busy' }
      }
      if ($status -eq 'Incoming') { $incoming += 1 }
    }
    if ($incoming -eq 1) { return @{ ok = $true; state = 'incoming' } }
    if ($incoming -gt 1) { return @{ ok = $true; state = 'ambiguous' } }
    return @{ ok = $true; state = 'idle' }
  } catch {
    $script:WindowsPhoneLine = $null
    return @{ ok = $false }
  }
}
function FindIncomingCallToast($window) {
  try {
    foreach ($candidate in @(RawSubtree $window)) {
      try {
        if ((NormalizedName $candidate) -ne $IncomingAnswerName -or !(SupportsInvoke $candidate)) { continue }
        $ancestor = $candidate
        for ($depth = 0; $depth -lt $MaxRawAncestorDepth; $depth += 1) {
          $ancestor = [System.Windows.Automation.TreeWalker]::RawViewWalker.GetParent($ancestor)
          if ($null -eq $ancestor) { break }
          $answer = FindExactVisibleAction $ancestor $IncomingAnswerName
          $message = FindExactVisibleAction $ancestor $IncomingMessageName
          $decline = FindExactVisibleAction $ancestor $IncomingDeclineName
          if ($null -ne $answer -and $null -ne $message -and $null -ne $decline -and
            (HasExactVisibleName $ancestor $IncomingAppName) -and
            (HasExactVisibleName $ancestor $IncomingTitle) -and
            (HasExactVisibleName $ancestor $IncomingSource)) {
            return @{ answer = $answer; decline = $decline }
          }
          if ([System.Windows.Automation.AutomationElement]::Compare($ancestor, $window)) { break }
        }
      } catch { }
    }
  } catch { }
  return $null
}
function HasDuration($window) {
  foreach ($id in $DurationIds) {
    $element = FindById $window $id
    try { if (VisibleEnabled $element -and [string]$element.Current.Name -match '^\s*\d{1,3}:\d{2}\s*$') { return $true } } catch { }
  }
  return $false
}
function ProcessIds([string[]]$names) {
  try { return @($names | ForEach-Object { Get-Process -Name $_ -ErrorAction SilentlyContinue } | ForEach-Object { [int]$_.Id }) }
  catch { return @() }
}
function RootWindowsForProcessIds([int[]]$ids) {
  $root = [System.Windows.Automation.AutomationElement]::RootElement
  if ($ids.Count -eq 0) { return @() }
  $windows = $root.FindAll([System.Windows.Automation.TreeScope]::Children, [System.Windows.Automation.Condition]::TrueCondition)
  return @($windows | Where-Object { try { $ids -contains [int]$_.Current.ProcessId } catch { $false } })
}
function NativeWindowsForProcessIds([int[]]$ids) {
  if ($ids.Count -eq 0) { return @() }
  $windows = @()
  foreach ($handle in [CortexInboundNotificationWindows]::ForProcessIds($ids)) {
    try {
      $element = [System.Windows.Automation.AutomationElement]::FromHandle($handle)
      if ($null -ne $element) { $windows += $element }
    } catch { }
  }
  return @($windows)
}
function PhoneWindows() { return @(RootWindowsForProcessIds (ProcessIds $PhoneLinkProcessName)) }
function NotificationWindows() { return @(NativeWindowsForProcessIds (ProcessIds $NotificationHostProcessNames)) }
function Observe() {
  if (@(ProcessIds $PhoneLinkProcessName).Count -eq 0) {
    return @{ state = 'degraded'; code = 'phone_link_process_unavailable' }
  }
  if (@(ProcessIds $NotificationHostProcessNames).Count -eq 0) {
    return @{ state = 'degraded'; code = 'windows_notification_host_unavailable' }
  }
  $callActivity = WindowsCallActivity
  if (!$callActivity.ok) {
    return @{ state = 'degraded'; code = 'phone_inbound_call_api_unavailable' }
  }
  if ($callActivity.state -eq 'busy') { return @{ state = 'busy'; code = '' } }
  if ($callActivity.state -eq 'incoming') { return @{ state = 'incoming'; code = '' } }
  if ($callActivity.state -eq 'ambiguous') {
    return @{ state = 'degraded'; code = 'phone_inbound_calls_ambiguous' }
  }
  $windows = @(PhoneWindows)
  $busy = $false
  foreach ($window in $windows) {
    $hasEnd = HasAny $window $EndIds
    if ($hasEnd -or (HasDuration $window)) { $busy = $true; continue }
  }
  if ($busy) { return @{ state = 'busy'; code = '' } }
  $incoming = 0
  foreach ($window in @(NotificationWindows)) {
    if ($null -ne (FindIncomingCallToast $window)) { $incoming += 1 }
  }
  if (HasIncomingCallNotification) { $incoming = [Math]::Max($incoming, 1) }
  if ($incoming -eq 1) { return @{ state = 'incoming'; code = '' } }
  if ($incoming -gt 1) { return @{ state = 'degraded'; code = 'phone_inbound_controls_ambiguous' } }
  return @{ state = 'idle'; code = '' }
}

$sequence = 0
$prior = ''
$heartbeat = [DateTime]::MinValue
while ($true) {
  try {
    $current = Observe
    if ($current.state -ne $prior -or ([DateTime]::UtcNow - $heartbeat).TotalSeconds -ge 5) {
      $sequence += 1
      Emit ([string]$current.state) $sequence ([string]$current.code)
      $prior = [string]$current.state
      $heartbeat = [DateTime]::UtcNow
    }
  } catch {
    $sequence += 1
    Emit 'degraded' $sequence 'phone_inbound_watcher_failed'
  }
  Start-Sleep -Milliseconds 250
}
`;

function encodedScript(source) {
  const compressed = gzipSync(Buffer.from(source, 'utf16le')).toString('base64');
  const bootstrap = [
    `$compressed = [Convert]::FromBase64String('${compressed}')`,
    '$inputStream = New-Object System.IO.MemoryStream(,$compressed)',
    '$gzip = New-Object System.IO.Compression.GZipStream($inputStream, [System.IO.Compression.CompressionMode]::Decompress)',
    '$reader = New-Object System.IO.StreamReader($gzip, [System.Text.Encoding]::Unicode)',
    'Invoke-Expression $reader.ReadToEnd()',
  ].join('; ');
  return Buffer.from(bootstrap, 'utf16le').toString('base64');
}

function createWindowsInboundWatcher({ spawn = spawnDefault, platform = process.platform } = {}) {
  if (typeof spawn !== 'function') throw new TypeError('The Windows inbound watcher dependencies are invalid.');
  let child = null;
  let buffer = '';
  let generation = 0;
  const listeners = new Set();

  function publish(value) {
    const state = value?.state;
    if (!['idle', 'incoming', 'busy', 'degraded'].includes(state)
      || !Number.isSafeInteger(value?.sequence) || value.sequence <= 0) return;
    generation += 1;
    const observation = Object.freeze({
      state,
      sequence: generation,
      ...(typeof value.code === 'string' && /^[a-z0-9_]{1,80}$/.test(value.code) ? { code: value.code } : {}),
    });
    for (const listener of [...listeners]) {
      try { listener(observation); } catch { }
    }
  }

  function start() {
    if (platform !== 'win32') throw new Error('Windows inbound watching requires Windows.');
    if (child) return;
    child = spawn('powershell.exe', [
      '-NoLogo', '-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass',
      '-WindowStyle', 'Hidden', '-EncodedCommand', encodedScript(WINDOWS_INBOUND_WATCHER_SCRIPT),
    ], { windowsHide: true, stdio: ['ignore', 'pipe', 'ignore'] });
    const owned = child;
    owned.stdout.on('data', (chunk) => {
      if (child !== owned) return;
      buffer += String(chunk);
      if (Buffer.byteLength(buffer, 'utf8') > MAX_OUTPUT_BYTES) { stop(); return; }
      let lineEnd;
      while ((lineEnd = buffer.indexOf('\n')) >= 0) {
        const line = buffer.slice(0, lineEnd).trim();
        buffer = buffer.slice(lineEnd + 1);
        if (!line) continue;
        try { publish(JSON.parse(line)); } catch { publish({ state: 'degraded', sequence: generation + 1, code: 'phone_inbound_watcher_protocol' }); }
      }
    });
    owned.once('error', () => {
      if (child === owned) publish({ state: 'degraded', sequence: 1, code: 'phone_inbound_watcher_unavailable' });
    });
    owned.once('exit', () => {
      if (child === owned) {
        child = null;
        buffer = '';
        publish({ state: 'degraded', sequence: 1, code: 'phone_inbound_watcher_stopped' });
      }
    });
  }

  function stop() {
    const owned = child;
    child = null;
    buffer = '';
    try { owned?.kill(); } catch { }
  }

  return Object.freeze({
    start,
    stop,
    subscribe(listener) {
      if (typeof listener !== 'function') throw new TypeError('The Windows inbound watcher listener is invalid.');
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    running: () => child !== null,
    build: WATCHER_BUILD,
  });
}

module.exports = {
  WATCHER_BUILD,
  WINDOWS_INBOUND_WATCHER_SCRIPT,
  createWindowsInboundWatcher,
};
