'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { EventEmitter } = require('node:events');

const {
  WINDOWS_PHONE_LINK_AUTOMATION_SCRIPT,
  createWindowsPhoneAutomationRunner,
} = require('./local-concierge-windows-phone-automation');

test('Windows Phone Link automation keeps selectors in the fixed PowerShell program', async () => {
  assert.match(WINDOWS_PHONE_LINK_AUTOMATION_SCRIPT, /CallingNodeAutomationId/);
  assert.match(WINDOWS_PHONE_LINK_AUTOMATION_SCRIPT, /PhoneExperienceHost/);
  assert.match(WINDOWS_PHONE_LINK_AUTOMATION_SCRIPT, /FindPhoneLinkWindows/);
  assert.match(WINDOWS_PHONE_LINK_AUTOMATION_SCRIPT, /AccumulatorTextBlock/);
  assert.match(WINDOWS_PHONE_LINK_AUTOMATION_SCRIPT, /ButtonBackspace/);
  assert.match(WINDOWS_PHONE_LINK_AUTOMATION_SCRIPT, /EndCallButton/);
  assert.match(WINDOWS_PHONE_LINK_AUTOMATION_SCRIPT, /System\.Runtime\.WindowsRuntime/);
  assert.match(WINDOWS_PHONE_LINK_AUTOMATION_SCRIPT, /Windows\.ApplicationModel\.Calls\.PhoneCallManager/);
  assert.match(WINDOWS_PHONE_LINK_AUTOMATION_SCRIPT, /Windows\.ApplicationModel\.Calls\.PhoneCallStore/);
  assert.match(WINDOWS_PHONE_LINK_AUTOMATION_SCRIPT, /Windows\.ApplicationModel\.Calls\.PhoneLine/);
  assert.match(WINDOWS_PHONE_LINK_AUTOMATION_SCRIPT, /Windows\.ApplicationModel\.Calls\.PhoneCallOperationStatus/);
  assert.match(WINDOWS_PHONE_LINK_AUTOMATION_SCRIPT, /function AwaitWinRt/);
  assert.match(WINDOWS_PHONE_LINK_AUTOMATION_SCRIPT, /function GetDefaultBluetoothPhoneLine/);
  assert.match(WINDOWS_PHONE_LINK_AUTOMATION_SCRIPT, /RequestStoreAsync/);
  assert.match(WINDOWS_PHONE_LINK_AUTOMATION_SCRIPT, /GetDefaultLineAsync/);
  assert.match(WINDOWS_PHONE_LINK_AUTOMATION_SCRIPT, /FromIdAsync/);
  assert.match(WINDOWS_PHONE_LINK_AUTOMATION_SCRIPT, /\[string\]\$line\.Transport -ne 'Bluetooth'/);
  assert.match(WINDOWS_PHONE_LINK_AUTOMATION_SCRIPT, /TransportDeviceId/);
  assert.match(WINDOWS_PHONE_LINK_AUTOMATION_SCRIPT, /function ReadIncomingPhoneCalls/);
  assert.match(WINDOWS_PHONE_LINK_AUTOMATION_SCRIPT, /GetAllActivePhoneCalls/);
  assert.match(WINDOWS_PHONE_LINK_AUTOMATION_SCRIPT, /AllActivePhoneCalls/);
  assert.match(WINDOWS_PHONE_LINK_AUTOMATION_SCRIPT, /\[string\]\$_\.Status -eq 'Incoming'/);
  assert.match(WINDOWS_PHONE_LINK_AUTOMATION_SCRIPT, /function WaitForPhoneCallTalking/);
  assert.match(WINDOWS_PHONE_LINK_AUTOMATION_SCRIPT, /\$status -eq 'Talking'/);
  assert.match(WINDOWS_PHONE_LINK_AUTOMATION_SCRIPT, /PhoneCallManagerType::IsCallActive/);
  assert.match(WINDOWS_PHONE_LINK_AUTOMATION_SCRIPT, /proof = 'windows_calls_talking'/);
  assert.match(WINDOWS_PHONE_LINK_AUTOMATION_SCRIPT, /function ProbeInbound/);
  assert.match(WINDOWS_PHONE_LINK_AUTOMATION_SCRIPT, /'probe_inbound' \{ Emit \(ProbeInbound\); continue \}/);
  assert.match(WINDOWS_PHONE_LINK_AUTOMATION_SCRIPT, /function ObserveInboundCall/);
  assert.match(WINDOWS_PHONE_LINK_AUTOMATION_SCRIPT, /\$call = \$script:InboundPhoneCall/);
  assert.match(WINDOWS_PHONE_LINK_AUTOMATION_SCRIPT, /proof = 'windows_call_object_active'/);
  assert.match(WINDOWS_PHONE_LINK_AUTOMATION_SCRIPT, /'observe_inbound' \{ Emit \(ObserveInboundCall\); continue \}/);
  assert.match(WINDOWS_PHONE_LINK_AUTOMATION_SCRIPT, /function WaitForInboundPhoneCallEnded/);
  assert.match(WINDOWS_PHONE_LINK_AUTOMATION_SCRIPT, /function EndInboundPhoneCall/);
  assert.match(WINDOWS_PHONE_LINK_AUTOMATION_SCRIPT, /AwaitWinRt \(\$call\.EndAsync\(\)\) \$PhoneCallOperationStatusType/);
  assert.match(WINDOWS_PHONE_LINK_AUTOMATION_SCRIPT, /proof = 'windows_call_object_ended'/);
  assert.match(WINDOWS_PHONE_LINK_AUTOMATION_SCRIPT, /phone_inbound_end_operation_failed/);
  assert.match(WINDOWS_PHONE_LINK_AUTOMATION_SCRIPT, /phone_inbound_end_unverified/);
  const hangupStart = WINDOWS_PHONE_LINK_AUTOMATION_SCRIPT.indexOf('function Hangup()');
  const hangupEnd = WINDOWS_PHONE_LINK_AUTOMATION_SCRIPT.indexOf('\n}\n\nfunction AnswerInbound', hangupStart);
  const hangupBody = WINDOWS_PHONE_LINK_AUTOMATION_SCRIPT.slice(hangupStart, hangupEnd);
  assert.match(hangupBody, /if \(\$null -ne \$script:InboundPhoneCall\)/);
  assert.ok(hangupBody.indexOf('return EndInboundPhoneCall') < hangupBody.indexOf('$window = FindPhoneWindow'));
  assert.match(WINDOWS_PHONE_LINK_AUTOMATION_SCRIPT, /function AnswerInbound/);
  assert.doesNotMatch(WINDOWS_PHONE_LINK_AUTOMATION_SCRIPT, /DeviceMetadataStorage\.json/);
  assert.doesNotMatch(WINDOWS_PHONE_LINK_AUTOMATION_SCRIPT, /function FindPhoneLinkDeviceId/);
  assert.doesNotMatch(WINDOWS_PHONE_LINK_AUTOMATION_SCRIPT, /function InvokeIncomingCallProtocol/);
  assert.doesNotMatch(WINDOWS_PHONE_LINK_AUTOMATION_SCRIPT, /ms-actioncenter:|ms-phone:calling|callingincomingcall|callingcallid=|deviceid=/i);
  assert.doesNotMatch(WINDOWS_PHONE_LINK_AUTOMATION_SCRIPT, /FindIncomingCallToast|ToggleNotificationCenter|RawDescendants/);
  assert.doesNotMatch(WINDOWS_PHONE_LINK_AUTOMATION_SCRIPT, /FindPhoneLinkIncomingControls|OpenIncomingCallSurface|WaitForPhoneLinkIncomingMatches/);
  assert.doesNotMatch(WINDOWS_PHONE_LINK_AUTOMATION_SCRIPT, /FindTrustedIncomingAnswerCandidates|ProcessIdProperty, \[int\]\$processId/);
  assert.doesNotMatch(WINDOWS_PHONE_LINK_AUTOMATION_SCRIPT, /\$AnswerAutomationIds|\$DeclineAutomationIds/);
  const answerInboundStart = WINDOWS_PHONE_LINK_AUTOMATION_SCRIPT.indexOf('function AnswerInbound()');
  const answerInboundEnd = WINDOWS_PHONE_LINK_AUTOMATION_SCRIPT.indexOf('\n}\n\nwhile ', answerInboundStart);
  const answerInboundBody = WINDOWS_PHONE_LINK_AUTOMATION_SCRIPT.slice(answerInboundStart, answerInboundEnd);
  assert.match(answerInboundBody, /PhoneCallManagerType::IsCallIncoming/);
  assert.match(answerInboundBody, /GetDefaultBluetoothPhoneLine/);
  assert.match(answerInboundBody, /ReadIncomingPhoneCalls/);
  assert.match(answerInboundBody, /\$calls\.Count -ne 1/);
  assert.match(answerInboundBody, /AcceptIncomingAsync/);
  assert.match(answerInboundBody, /\[string\]\$operationStatus -ne 'Succeeded'/);
  assert.match(answerInboundBody, /phone_inbound_answer_action_unavailable/);
  assert.match(answerInboundBody, /phone_inbound_calls_ambiguous/);
  assert.match(answerInboundBody, /phone_inbound_answer_operation_failed/);
  assert.match(answerInboundBody, /\$script:InboundPhoneCall = \$calls\[0\]/);
  assert.doesNotMatch(answerInboundBody, /Start-Process|DeviceMetadataStorage|InvokeIncomingCallProtocol|InvokePattern/);
  assert.match(WINDOWS_PHONE_LINK_AUTOMATION_SCRIPT, /function ClearAccumulator/);
  assert.match(WINDOWS_PHONE_LINK_AUTOMATION_SCRIPT, /keybd_event/);
  assert.match(WINDOWS_PHONE_LINK_AUTOMATION_SCRIPT, /SetCursorPos/);
  assert.match(WINDOWS_PHONE_LINK_AUTOMATION_SCRIPT, /mouse_event/);
  assert.match(WINDOWS_PHONE_LINK_AUTOMATION_SCRIPT, /MouseLeftDown/);
  assert.match(WINDOWS_PHONE_LINK_AUTOMATION_SCRIPT, /PlusHoldMilliseconds/);
  assert.match(WINDOWS_PHONE_LINK_AUTOMATION_SCRIPT, /function SendPlus/);
  assert.match(WINDOWS_PHONE_LINK_AUTOMATION_SCRIPT, /function FocusKeyboardControl/);
  assert.match(WINDOWS_PHONE_LINK_AUTOMATION_SCRIPT, /FocusAttemptCount/);
  assert.match(WINDOWS_PHONE_LINK_AUTOMATION_SCRIPT, /AttachThreadInput/);
  assert.match(WINDOWS_PHONE_LINK_AUTOMATION_SCRIPT, /SetActiveWindow/);
  assert.match(WINDOWS_PHONE_LINK_AUTOMATION_SCRIPT, /SetFocus/);
  assert.match(WINDOWS_PHONE_LINK_AUTOMATION_SCRIPT, /SwitchToThisWindow/);
  assert.match(WINDOWS_PHONE_LINK_AUTOMATION_SCRIPT, /\$targetThread/);
  const findPhoneWindowStart = WINDOWS_PHONE_LINK_AUTOMATION_SCRIPT.indexOf('function FindPhoneWindow()');
  const findPhoneWindowEnd = WINDOWS_PHONE_LINK_AUTOMATION_SCRIPT.indexOf('\n}\n\nfunction HasDialerView', findPhoneWindowStart);
  const findPhoneWindowBody = WINDOWS_PHONE_LINK_AUTOMATION_SCRIPT.slice(findPhoneWindowStart, findPhoneWindowEnd);
  assert.ok(findPhoneWindowBody.indexOf("if ($null -ne (FindEndCall")
    < findPhoneWindowBody.indexOf("if ($null -ne (FindById $window 'ConnectivityCardOpenButton')"));
  assert.match(WINDOWS_PHONE_LINK_AUTOMATION_SCRIPT, /SelectionItemPattern/);
  assert.match(WINDOWS_PHONE_LINK_AUTOMATION_SCRIPT, /function SelectCallsTab/);
  assert.match(WINDOWS_PHONE_LINK_AUTOMATION_SCRIPT, /phone_link_window_focus_failed/);
  assert.match(WINDOWS_PHONE_LINK_AUTOMATION_SCRIPT, /phone_link_keyboard_focus_failed/);
  assert.match(WINDOWS_PHONE_LINK_AUTOMATION_SCRIPT, /phone_link_keyboard_control_unavailable/);
  assert.match(WINDOWS_PHONE_LINK_AUTOMATION_SCRIPT, /VirtualKeyByDigit/);
  assert.match(WINDOWS_PHONE_LINK_AUTOMATION_SCRIPT, /phone_plus_update_timeout/);
  assert.match(WINDOWS_PHONE_LINK_AUTOMATION_SCRIPT, /\[\^\+0-9\]/);
  assert.match(WINDOWS_PHONE_LINK_AUTOMATION_SCRIPT, /phone_accumulator_update_timeout/);
  assert.match(WINDOWS_PHONE_LINK_AUTOMATION_SCRIPT, /accumulatorEmpty/);
  assert.match(WINDOWS_PHONE_LINK_AUTOMATION_SCRIPT, /end_control_and_duration/);
  const calls = [];
  const runner = createWindowsPhoneAutomationRunner({
    platform: 'win32',
    commandRunner: async (request) => {
      calls.push(request);
      if (request.command === 'probe') return { ok: true, keypad: true, connectedCard: true, accumulatorEmpty: true, currentCall: 'idle', state: 'idle' };
      if (request.command === 'probe_inbound') return { ok: true, state: 'idle' };
      if (request.command === 'observe_inbound') return { ok: true, state: 'connected', proof: 'windows_call_object_active' };
      if (request.command === 'dial') return { ok: true, state: 'dialing' };
      if (request.command === 'answer_inbound') return { ok: true, state: 'connected', proof: 'windows_calls_talking' };
      if (request.command === 'monitor') return { ok: true, state: 'connected' };
      if (request.command === 'monitor_end' || request.command === 'hangup' || request.command === 'reconcile_idle') return { ok: true, state: 'ended' };
      return { ok: false, code: 'invalid' };
    },
  });
  assert.deepEqual(await runner.probe(), { ok: true, keypad: true, connectedCard: true, accumulatorEmpty: true, currentCall: 'idle', state: 'idle' });
  assert.deepEqual(await runner.probeInbound(), { ok: true, state: 'idle' });
  assert.deepEqual(await runner.dial('+84901234567'), { ok: true, state: 'dialing' });
  assert.deepEqual(await runner.answerInbound(), { ok: true, state: 'connected', proof: 'windows_calls_talking' });
  assert.deepEqual(await runner.observeInbound(), { ok: true, state: 'connected', proof: 'windows_call_object_active' });
  assert.deepEqual(calls, [
    { command: 'probe' },
    { command: 'probe_inbound' },
    { command: 'dial', phone: '+84901234567' },
    { command: 'answer_inbound' },
    { command: 'observe_inbound' },
  ]);
  await runner.dispose();
});

test('Windows Phone Link runner is inert off Windows and rejects non-E.164 dial input', async () => {
  let called = false;
  const runner = createWindowsPhoneAutomationRunner({
    platform: 'darwin',
    commandRunner: async () => { called = true; },
  });
  assert.deepEqual(await runner.probe(), { ok: false, code: 'unsupported_platform' });
  assert.throws(() => runner.dial('84901234567'), (error) => error.code === 'windows_phone_automation_invalid');
  assert.equal(called, false);
});

test('Windows Phone Link diagnostics capture bounded state without UI labels or targets', async () => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'cortex-phone-link-'));
  const logPath = path.join(directory, 'diagnostics.ndjson');
  let spawnInvocation = null;
  const spawn = (executable, args, options) => {
    spawnInvocation = { executable, args, options };
    const child = new EventEmitter();
    child.stdout = new EventEmitter();
    child.stderr = new EventEmitter();
    child.stdin = {
      write(payload) {
        const request = JSON.parse(payload);
        const result = request.command === 'probe'
          ? { ok: true, keypad: true, connectedCard: true, accumulatorEmpty: true, currentCall: 'idle', state: 'idle' }
          : request.command === 'monitor'
            ? { ok: true, state: 'connected', proof: 'end_control_and_duration' }
            : request.command === 'hangup'
              ? { ok: true, state: 'ended', proof: 'windows_call_object_ended' }
          : { ok: false, code: 'phone_accumulator_clear_timeout', state: 'idle' };
        setImmediate(() => child.stdout.emit('data', `${JSON.stringify(result)}\n`));
        return true;
      },
    };
    child.kill = () => undefined;
    return child;
  };
  const runner = createWindowsPhoneAutomationRunner({ platform: 'win32', spawn, logPath });
  try {
    await runner.probe();
    await runner.monitor();
    await runner.hangup();
    assert.equal(spawnInvocation.executable, 'powershell.exe');
    assert.equal(spawnInvocation.options.windowsHide, false);
    const windowStyleIndex = spawnInvocation.args.indexOf('-WindowStyle');
    assert.equal(spawnInvocation.args[windowStyleIndex + 1], 'Hidden');
    const encodedIndex = spawnInvocation.args.indexOf('-EncodedCommand');
    assert.ok(spawnInvocation.args[encodedIndex + 1].length < 4_096);
    assert.ok(spawnInvocation.options.env.CORTEX_PHONE_LINK_AUTOMATION_GZIP_B64.length > 1_000);
    assert.equal(spawnInvocation.args.join(' ').includes('Accept on PC'), false);
    const entries = fs.readFileSync(logPath, 'utf8').trim().split(/\r?\n/).map((line) => JSON.parse(line));
    const entry = entries[0];
    assert.deepEqual(entry, {
      at: entry.at,
      event: 'windows_phone_automation_command',
      command: 'probe',
      ok: true,
      ms: entry.ms,
      state: 'idle',
      current_call: 'idle',
      accumulator_empty: true,
    });
    assert.equal(JSON.stringify(entry).includes('AccumulatorTextBlock'), false);
    assert.equal(JSON.stringify(entry).includes('+84901234567'), false);
    assert.deepEqual(entries[1], {
      at: entries[1].at,
      event: 'windows_phone_automation_command',
      command: 'monitor',
      ok: true,
      ms: entries[1].ms,
      state: 'connected',
      connection_proof: 'end_control_and_duration',
    });
    assert.deepEqual(entries[2], {
      at: entries[2].at,
      event: 'windows_phone_automation_command',
      command: 'hangup',
      ok: true,
      ms: entries[2].ms,
      state: 'ended',
      connection_proof: 'windows_call_object_ended',
    });
  } finally {
    await runner.dispose();
    fs.rmSync(directory, { recursive: true, force: true });
  }
});

test('cancelled end monitor cannot reject the replacement hangup process', async () => {
  const children = [];
  let resolveHangupWrite;
  const hangupWritten = new Promise((resolve) => { resolveHangupWrite = resolve; });
  const spawn = () => {
    const child = new EventEmitter();
    child.stdout = new EventEmitter();
    child.stderr = new EventEmitter();
    child.stdin = {
      write(payload) {
        const request = JSON.parse(payload);
        child.request = request;
        if (request.command === 'hangup') resolveHangupWrite(child);
        return true;
      },
    };
    child.kill = () => { child.killed = true; };
    children.push(child);
    return child;
  };
  const runner = createWindowsPhoneAutomationRunner({ platform: 'win32', spawn });
  const controller = new AbortController();
  try {
    const monitor = runner.monitorEnd({ signal: controller.signal });
    await new Promise((resolve) => setImmediate(resolve));
    assert.equal(children[0].request.command, 'monitor_end');

    controller.abort();
    const hangup = runner.hangup();
    await assert.rejects(monitor, (error) => error.code === 'windows_phone_automation_cancelled');
    const replacement = await hangupWritten;
    assert.equal(children.length, 2);
    assert.equal(replacement.request.command, 'hangup');

    children[0].emit('exit', 1);
    replacement.stdout.emit('data', `${JSON.stringify({ ok: true, state: 'ended' })}\n`);
    assert.deepEqual(await hangup, { ok: true, state: 'ended' });
  } finally {
    await runner.dispose();
  }
});
