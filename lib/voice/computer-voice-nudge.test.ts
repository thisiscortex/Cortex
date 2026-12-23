// @ts-expect-error Bun provides this module in the test runner.
import { describe, expect, test } from 'bun:test';
import { diveVoiceComputerControl, isDiveComputerExec, isDiveVoiceTurn, shouldCaptionDiveTool, shouldEnsureDivePublisher, shouldShowComputerVoiceNudge } from './computer-voice-nudge';

describe('computer voice nudge', () => {
  test('shows while voice is live and computer is off', () => {
    expect(shouldShowComputerVoiceNudge({ voiceActive: true, computerControlOn: false, canEnable: true })).toBe(true);
  });
  test('hides when computer is already on', () => {
    expect(shouldShowComputerVoiceNudge({ voiceActive: true, computerControlOn: true, canEnable: true })).toBe(false);
  });
  test('hides when voice is idle', () => {
    expect(shouldShowComputerVoiceNudge({ voiceActive: false, computerControlOn: false, canEnable: true })).toBe(false);
  });
  test('hides when there is no way to enable', () => {
    expect(shouldShowComputerVoiceNudge({ voiceActive: true, computerControlOn: false, canEnable: false })).toBe(false);
  });
});

describe('dive voice turn marker', () => {
  test('marks only dive-requested calls', () => {
    expect(isDiveVoiceTurn(true)).toBe(true);
    expect(isDiveVoiceTurn(false)).toBe(false);
  });
  test('captions tool events only on dive turns', () => {
    expect(shouldCaptionDiveTool(true, 'tool')).toBe(true);
    expect(shouldCaptionDiveTool(false, 'tool')).toBe(false);
    expect(shouldCaptionDiveTool(true, 'message')).toBe(false);
  });
  test('screen poll runs only for dive turns', () => {
    expect(shouldEnsureDivePublisher(true)).toBe(true);
    expect(shouldEnsureDivePublisher(false)).toBe(false);
  });
  test('exec-wrapped computer calls caption as computer use', () => {
    expect(isDiveComputerExec('exec', 'tools.mcp__computer_control__computer_use({action:"capture"})')).toBe(true);
    expect(isDiveComputerExec('exec', 'tools.mcp__cortex__browser_navigate({})')).toBe(false);
    expect(isDiveComputerExec('exec', '1 + 1')).toBe(false);
    expect(isDiveComputerExec('computer_use', 'x')).toBe(false);
    expect(isDiveComputerExec('exec', undefined)).toBe(false);
  });
});

describe('dive voice computer control', () => {
  test('dive forces computer on even when the session setting is off', () => {
    expect(diveVoiceComputerControl(false, true)).toBe(true);
  });
  test('keeps the session setting when dive is not requested', () => {
    expect(diveVoiceComputerControl(true, false)).toBe(true);
    expect(diveVoiceComputerControl(false, false)).toBe(false);
  });
});

// The Enable button can be tapped while the call is still starting; a value
// captured at mic-tap time would send computerControl=false under a UI "ON".
describe('computer opt-in during voice start', () => {
  test('the realtime start reads the latest value through a ref', async () => {
    const { readFileSync } = await import('node:fs');
    const source: string = readFileSync('components/chat/composer/ChatComposer.tsx', 'utf8');
    expect(source).toContain('const sentComputerControl = diveVoiceComputerControl(voiceComputerControlRef.current,');
    expect(source).toContain('!sentComputerControl && voiceComputerControlRef.current');
  });

  test('a draft opt-in is saved under the session engine, not the sidebar tab', async () => {
    const { readFileSync } = await import('node:fs');
    const source: string = readFileSync('components/SessionsApp.tsx', 'utf8');
    expect(source).toContain('?provider=${cliProviderForKey(owner)}');
  });
});
