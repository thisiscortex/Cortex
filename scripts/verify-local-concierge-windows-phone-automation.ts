import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { localConciergeFeatureFlags } from '../lib/local-concierge/feature-flags';

const root = process.cwd();
const read = (file: string) => fs.readFileSync(path.join(root, file), 'utf8');
const source = read('electron/local-concierge-windows-phone-automation.js');
const inboundWatcher = read('electron/local-concierge-windows-inbound-watcher.js');
const adapter = read('electron/local-concierge-windows.js');
const main = read('electron/main.js');
const route = read('app/api/local-concierge/mcp/route.ts');
const coordinator = read('lib/local-concierge/coordinator.ts');

assert.match(source, /-EncodedCommand/);
assert.match(source, /-WindowStyle', 'Hidden'/);
assert.match(source, /windowsHide: false/);
assert.match(source, /gzipSync/);
assert.match(source, /keybd_event/);
assert.match(source, /SetCursorPos/);
assert.match(source, /mouse_event/);
assert.match(source, /MouseLeftDown/);
assert.match(source, /PlusHoldMilliseconds/);
assert.match(source, /function SendPlus/);
assert.match(source, /function FocusKeyboardControl/);
assert.match(source, /FocusAttemptCount/);
assert.match(source, /AttachThreadInput/);
assert.match(source, /SelectionItemPattern/);
assert.match(source, /function SelectCallsTab/);
assert.match(source, /phone_link_window_focus_failed/);
assert.match(source, /phone_link_keyboard_focus_failed/);
assert.match(source, /phone_link_keyboard_control_unavailable/);
assert.match(source, /AccumulatorTextBlock/);
assert.match(source, /ButtonBackspace/);
assert.match(source, /EndCallButton/);
assert.match(source, /CallingNodeAutomationId/);
assert.match(source, /System\.Runtime\.WindowsRuntime/);
assert.match(source, /Windows\.ApplicationModel\.Calls\.PhoneCallManager/);
assert.match(source, /Windows\.ApplicationModel\.Calls\.PhoneCallStore/);
assert.match(source, /Windows\.ApplicationModel\.Calls\.PhoneLine/);
assert.match(source, /Windows\.ApplicationModel\.Calls\.PhoneCallOperationStatus/);
assert.match(source, /function AwaitWinRt/);
assert.match(source, /function GetDefaultBluetoothPhoneLine/);
assert.match(source, /RequestStoreAsync/);
assert.match(source, /GetDefaultLineAsync/);
assert.match(source, /FromIdAsync/);
assert.match(source, /\[string\]\$line\.Transport -ne 'Bluetooth'/);
assert.match(source, /TransportDeviceId/);
assert.match(source, /function ReadIncomingPhoneCalls/);
assert.match(source, /GetAllActivePhoneCalls/);
assert.match(source, /AllActivePhoneCalls/);
assert.match(source, /\[string\]\$_\.Status -eq 'Incoming'/);
assert.match(source, /function WaitForPhoneCallTalking/);
assert.match(source, /\$status -eq 'Talking'/);
assert.match(source, /PhoneCallManagerType::IsCallActive/);
assert.match(source, /proof = 'windows_calls_talking'/);
assert.match(source, /function ProbeInbound/);
assert.match(source, /probe_inbound/);
assert.match(source, /function ObserveInboundCall/);
assert.match(source, /\$call = \$script:InboundPhoneCall/);
assert.match(source, /proof = 'windows_call_object_active'/);
assert.match(source, /observe_inbound/);
assert.match(source, /function WaitForInboundPhoneCallEnded/);
assert.match(source, /function EndInboundPhoneCall/);
assert.match(source, /AwaitWinRt \(\$call\.EndAsync\(\)\) \$PhoneCallOperationStatusType/);
assert.match(source, /proof = 'windows_call_object_ended'/);
assert.match(source, /phone_inbound_end_operation_failed/);
assert.match(source, /phone_inbound_end_unverified/);
const hangupStart = source.indexOf('function Hangup()');
const hangupEnd = source.indexOf('\n}\n\nfunction AnswerInbound', hangupStart);
const hangupBody = source.slice(hangupStart, hangupEnd);
assert.match(hangupBody, /if \(\$null -ne \$script:InboundPhoneCall\)/);
assert.ok(hangupBody.indexOf('return EndInboundPhoneCall') < hangupBody.indexOf('$window = FindPhoneWindow'));
assert.match(source, /function AnswerInbound/);
assert.match(source, /PhoneCallManagerType::IsCallIncoming/);
assert.match(source, /\$calls\.Count -ne 1/);
assert.match(source, /AcceptIncomingAsync/);
assert.match(source, /\[string\]\$operationStatus -ne 'Succeeded'/);
assert.match(source, /\$script:InboundPhoneCall = \$calls\[0\]/);
assert.doesNotMatch(source, /\$AnswerAutomationIds|\$DeclineAutomationIds/);
assert.doesNotMatch(source, /DeviceMetadataStorage\.json|InvokeIncomingCallProtocol|ms-actioncenter:|ms-phone:calling|callingincomingcall|callingcallid=|deviceid=/i);
assert.doesNotMatch(source, /FindIncomingCallToast|ToggleNotificationCenter|RawDescendants/);
assert.doesNotMatch(source, /FindPhoneLinkIncomingControls|OpenIncomingCallSurface|WaitForPhoneLinkIncomingMatches/);
assert.doesNotMatch(source, /FindTrustedIncomingAnswerCandidates|ProcessIdProperty, \[int\]\$processId/);
assert.match(inboundWatcher, /ShellExperienceHost/);
assert.match(inboundWatcher, /'ShellHost'/);
assert.match(inboundWatcher, /Accept on PC/);
assert.match(inboundWatcher, /Incoming Call/);
assert.match(inboundWatcher, /via Phone Link/);
assert.match(inboundWatcher, /Windows\.ApplicationModel\.Calls\.PhoneCallManager/);
assert.match(inboundWatcher, /Windows\.ApplicationModel\.Calls\.PhoneCallStore/);
assert.match(inboundWatcher, /Windows\.ApplicationModel\.Calls\.PhoneLine/);
assert.match(inboundWatcher, /function WindowsCallActivity/);
assert.match(inboundWatcher, /GetAllActivePhoneCalls/);
assert.match(inboundWatcher, /OperationStatus/);
assert.match(inboundWatcher, /\$status -eq 'Talking'/);
assert.match(inboundWatcher, /\$status -eq 'Held'/);
assert.match(inboundWatcher, /\$status -eq 'Dialing'/);
assert.match(inboundWatcher, /\$status -eq 'Incoming'/);
assert.match(inboundWatcher, /phone_inbound_calls_ambiguous/);
assert.match(inboundWatcher, /function FindIncomingCallToast/);
assert.match(inboundWatcher, /CortexInboundNotificationWindows/);
assert.match(inboundWatcher, /EnumWindows/);
assert.match(inboundWatcher, /AutomationElement\]::FromHandle/);
assert.match(inboundWatcher, /function NormalizedName/);
assert.match(inboundWatcher, /-replace '\\s\+', ' '/);
assert.match(inboundWatcher, /function RawDescendants/);
assert.match(inboundWatcher, /TreeWalker\]::RawViewWalker/);
assert.match(inboundWatcher, /\$MaxRawTraversalNodes = 1024/);
assert.match(inboundWatcher, /\$MaxRawTraversalDepth = 24/);
assert.match(inboundWatcher, /function SupportsInvoke/);
assert.match(inboundWatcher, /TryGetCurrentPattern\(\[System\.Windows\.Automation\.InvokePattern\]::Pattern/);
assert.doesNotMatch(inboundWatcher, /\$AnswerIds|\$DeclineIds|Answer call/);
assert.match(source, /function ClearAccumulator/);
assert.match(source, /phone_plus_update_timeout/);
assert.match(source, /\[\^\+0-9\]/);
assert.match(source, /phone_accumulator_update_timeout/);
assert.match(source, /accumulatorEmpty/);
assert.match(adapter, /openSealedCapability/);
assert.match(adapter, /automaticDialFailureBlocker/);
assert.match(adapter, /windows-phone-link-automated-dev-v1/);
assert.match(main, /CORTEX_LOCAL_CONCIERGE_WINDOWS_PHONE_AUTOMATION/);
assert.match(main, /function windowsPhoneAutomationEnabled\(\)\s*\{\s*return isDev/);
assert.match(main, /state: \['idle', 'ringing', 'connected'\]/);
assert.match(main, /accumulatorEmpty: result\?\.accumulatorEmpty === true/);
assert.match(route, /useWindowsPhoneAutomation/);
assert.match(coordinator, /const phoneConfig = LOCAL_CONCIERGE_PHONE_PLATFORM_CONFIG\[phonePlatform\]/);
assert.match(coordinator, /automatic_phone_dial_failed/);
assert.match(coordinator, /targetPlatform = localConciergePhonePlatformForProcess\(\)/);

const env: NodeJS.ProcessEnv = {
  CORTEX_LOCAL_CONCIERGE_ENABLED: '1',
  CORTEX_LOCAL_CONCIERGE_UI: '1',
  CORTEX_LOCAL_CONCIERGE_DIRECT_CALL: '1',
  CORTEX_LOCAL_CONCIERGE_ASSISTED_DIAL: '1',
  CORTEX_LOCAL_CONCIERGE_AUTOMATIC_DIAL: '1',
  CORTEX_LOCAL_CONCIERGE_WINDOWS_PHONE_LINK_HANDOFF: '1',
  CORTEX_LOCAL_CONCIERGE_WINDOWS_PHONE_AUTOMATION: '1',
  CORTEX_LOCAL_CONCIERGE_BUSINESS_CALL_REALTIME: '1',
  CORTEX_LOCAL_CONCIERGE_WINDOWS_CALL_AUDIO: '1',
  CORTEX_LOCAL_CONCIERGE_WINDOWS_VOICEMEETER: '1',
  NODE_ENV: 'development',
};
assert.equal(localConciergeFeatureFlags(env, 'win32').windowsPhoneAutomation, true);
assert.equal(localConciergeFeatureFlags(env, 'darwin').windowsPhoneAutomation, false);

console.log('PASS: Windows Phone Link UIA automation is fixed-selector, sealed-target, separately gated, and scheduled only when explicitly enabled.');
