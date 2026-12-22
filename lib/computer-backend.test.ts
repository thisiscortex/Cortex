// @ts-expect-error Bun provides this module in the test runner.
import { describe, expect, test } from 'bun:test';

import { DESKDIVE_TOOL_NAMES, computerBackendsFor, effectiveComputerBackend, normalizeComputerBackend } from './computer-backend';
import { CHAT_HUD_DESKDIVE_SURFACE_BLOCK, CHAT_HUD_SURFACE_BLOCK, surfaceContextBlockFor } from './surface-context';
import { computerInstructionForTurn } from './voice/realtime-executor-context';
import { isHostTrustedMcpElicitation } from './engines/codex-app-server';
import { computerControlSpawnSpec } from './computer-control';


describe('computer backend selection', () => {
  test('unknown values normalize to cua and deskdive needs an image provider', () => {
    expect(normalizeComputerBackend('deskdive')).toBe('deskdive');
    for (const bad of [undefined, null, '', 'DESKDIVE', 5, {}]) expect(normalizeComputerBackend(bad)).toBe('cua');
    expect(effectiveComputerBackend('claude', 'deskdive')).toBe('deskdive');
    expect(effectiveComputerBackend('codex', 'deskdive')).toBe('deskdive');
    for (const provider of ['grok', 'kimi', 'local', 'meta', 'antigravity', undefined]) {
      expect(effectiveComputerBackend(provider, 'deskdive')).toBe('cua');
    }
    expect(effectiveComputerBackend('claude', 'cua')).toBe('cua');
  });

  test('openai is codex only and a stored nutjs choice falls back to cua', () => {
    expect(normalizeComputerBackend('nutjs')).toBe('cua');
    expect(effectiveComputerBackend('codex', 'openai')).toBe('openai');
    for (const provider of ['claude', 'grok', 'kimi', undefined]) expect(effectiveComputerBackend(provider, 'openai')).toBe('cua');
    expect(computerBackendsFor('codex')).toEqual(['cua', 'deskdive', 'openai']);
    expect(computerBackendsFor('claude')).toEqual(['cua', 'deskdive']);
    expect(computerBackendsFor('grok')).toEqual(['cua']);
  });
});

describe('backend-specific instructions', () => {
  test('cua stays the default and deskdive swaps both blocks', () => {
    expect(surfaceContextBlockFor('chat-hud')).toBe(CHAT_HUD_SURFACE_BLOCK);
    expect(surfaceContextBlockFor('chat-hud', 'deskdive')).toBe(CHAT_HUD_DESKDIVE_SURFACE_BLOCK);
    // Outside the HUD a DeskDive session gets only the short tool-priority block.
    expect(surfaceContextBlockFor('cortex', 'deskdive')).toContain('Computer tools come first');
    expect(surfaceContextBlockFor('cortex', 'cua')).toBe('');
    expect(CHAT_HUD_DESKDIVE_SURFACE_BLOCK).toContain('desktop_observe');
    expect(CHAT_HUD_DESKDIVE_SURFACE_BLOCK).not.toContain('computer_use');
    const cua = computerInstructionForTurn({ surface: 'chat-hud', computerControl: true });
    const dive = computerInstructionForTurn({ surface: 'chat-hud', computerControl: true, computerBackend: 'deskdive' });
    expect(cua).toContain('computer_use');
    expect(dive).toContain('desktop_act');
    expect(dive).toContain('session_not_active');
    expect(dive).not.toContain('computer_use');
    for (const verb of ['mở', 'chụp màn hình', 'nhấn', 'bấm', 'gõ', 'đóng', 'tìm']) expect(dive).toContain(verb);
    expect(computerInstructionForTurn({ surface: 'chat-hud', computerControl: false, computerBackend: 'deskdive' })).toBe('');
  });

  test('codex trusts exactly the DeskDive tools plus computer_use on computer_control', () => {
    const call = (server: string, toolName: string) => isHostTrustedMcpElicitation('mcpServer/elicitation/request', { serverName: server, toolName, message: '' });
    for (const tool of DESKDIVE_TOOL_NAMES) expect(call('computer_control', tool)).toBe(true);
    expect(call('computer_control', 'computer_use')).toBe(true);
    expect(call('computer_control', 'session_resume')).toBe(false);
    expect(call('computer_control', 'desktop_unknown')).toBe(false);
    expect(call('other_server', 'desktop_act')).toBe(false);
    expect(DESKDIVE_TOOL_NAMES.has('session_resume')).toBe(false);
  });
});

describe('spawn-time backend lookup', () => {
  // Runs in a child with a throwaway HOME and CORTEX_PROJECT_DIR (the settings file lives in the project dir): it writes session settings, which
  // must never land in the developer's real ~/.cortex-ai-sessions.
  test('finds a scoped session row by provider and id (the row the HUD actually writes)', async () => {
    const { mkdtempSync, rmSync } = await import('node:fs');
    const { tmpdir } = await import('node:os');
    const { join } = await import('node:path');
    const { spawnSync } = await import('node:child_process');
    const home = mkdtempSync(join(tmpdir(), 'cb-'));
    const code = `
      import { setScopedSessionSettings, findSessionSettings } from ${JSON.stringify(join(__dirname, 'session-settings'))};
      const id = { provider: 'codex', providerHomeKey: 'home-a', sessionId: 'find-1' };
      const out = [findSessionSettings('codex', 'find-1').computerBackend];
      setScopedSessionSettings(id, { computerControl: true, computerBackend: 'deskdive' });
      out.push(findSessionSettings('codex', 'find-1').computerBackend, findSessionSettings('claude', 'find-1').computerBackend);
      setScopedSessionSettings({ ...id, providerHomeKey: 'home-b' }, { computerBackend: 'cua' });
      out.push(findSessionSettings('codex', 'find-1').computerBackend);
      console.log(JSON.stringify(out));`;
    try {
      const run = spawnSync(process.execPath, ['-e', code], { env: { ...process.env, HOME: home, CORTEX_PROJECT_DIR: home, CORTEX_SHARED_STATE_DIR: home }, cwd: home, encoding: 'utf8' });
      expect(run.status).toBe(0);
      // cua before any row; deskdive once the scoped row exists; other provider unaffected;
      // two homes for the same id is ambiguous and fails closed to cua.
      expect(JSON.parse(run.stdout.trim().split('\n').pop() || '[]')).toEqual(['cua', 'deskdive', 'cua', 'cua']);
    } finally {
      rmSync(home, { recursive: true, force: true });
    }
  });
});

describe('spawn spec for non-HUD turns', () => {
  const base = { provider: 'codex', slug: 'demo', sessionId: 's-1', providerHomeKey: 'h' };
  const identity = base as never;
  test('an explicit DeskDive choice avoids the legacy server even without HUD mutation', () => {
    const spec = computerControlSpawnSpec('s-1', identity, { computerBackend: 'deskdive' });
    expect(spec?.serverPath.endsWith('deskdive-server.mjs')).toBe(true);
    expect(spec?.env.CC_DESKDIVE_ENABLED).toBe('1');
    const cua = computerControlSpawnSpec('s-1', identity, { computerBackend: 'cua' });
    expect(cua?.serverPath.endsWith('/server.mjs')).toBe(true);
    expect(computerControlSpawnSpec('s-1', { ...base, provider: 'grok' } as never, { computerBackend: 'deskdive' })?.env.CC_DESKDIVE_ENABLED).toBe('0');
  });

  test('HUD turns pick the server that matches the chosen backend', () => {
    const hud = { enableCuaMutation: true };
    expect(computerControlSpawnSpec('s-1', identity, { ...hud, computerBackend: 'cua' })?.serverPath.endsWith('cua-server.mjs')).toBe(true);
    // OpenAI Computer Use is Codex's own plugin: no Cortex server at all.
    expect(computerControlSpawnSpec('s-1', identity, { ...hud, computerBackend: 'openai' })).toBeNull();
    // A provider that cannot use it keeps the CUA surface rather than losing computer control.
    expect(computerControlSpawnSpec('s-1', { ...base, provider: 'claude' } as never, { ...hud, computerBackend: 'openai' })?.serverPath.endsWith('cua-server.mjs')).toBe(true);
  });
});

describe('computer tools first', () => {
  test('DeskDive guidance tells the agent to observe only when needed and not reach for a shell', () => {
    for (const block of [surfaceContextBlockFor('chat-hud', 'deskdive'), surfaceContextBlockFor('main', 'deskdive')]) {
      expect(block).toContain('desktop_observe');
      expect(block).toContain('AppleScript');
      expect(block).toContain('Call `desktop_observe` first only when');
    }
    expect(computerInstructionForTurn({ surface: 'chat-hud', computerControl: true, computerBackend: 'deskdive' })).toContain('call `desktop_observe` first only when');
  });

  test('DeskDive guidance asks for one batch call and a one-sentence answer', () => {
    for (const block of [surfaceContextBlockFor('chat-hud', 'deskdive'), surfaceContextBlockFor('main', 'deskdive')]) {
      expect(block).toContain('desktop_act_batch');
      expect(block).toContain('straight away');
      expect(block).toContain('one short sentence');
    }
    const realtime = computerInstructionForTurn({ surface: 'chat-hud', computerControl: true, computerBackend: 'deskdive' });
    expect(realtime).toContain('desktop_act_batch');
    expect(realtime).toContain('one short sentence');
  });

  test('outside the HUD only non-CUA backends add guidance', () => {
    expect(surfaceContextBlockFor('main', 'cua')).toBe('');
    expect(surfaceContextBlockFor('main', 'openai')).not.toBe('');
    expect(surfaceContextBlockFor('main', 'openai')).not.toBe('');
    expect(surfaceContextBlockFor('chat-hud', 'openai')).toContain('computer-control tools');
  });
});

describe('session capability reuse', () => {
  const id = (sessionId: string) => ({ provider: 'codex', slug: 'demo', sessionId, providerHomeKey: 'h' }) as never;
  test('consecutive turns of a session share one capability so a held process can be reused', () => {
    const a = computerControlSpawnSpec('s', id('reuse-1'), { computerBackend: 'deskdive' });
    const b = computerControlSpawnSpec('s', id('reuse-1'), { computerBackend: 'deskdive' });
    expect(b?.env.CC_SESSION_KEY).toBe(a?.env.CC_SESSION_KEY);
    expect(b?.env.CC_ACTION_TOKEN).toBe(a?.env.CC_ACTION_TOKEN);
    const other = computerControlSpawnSpec('s', id('reuse-2'), { computerBackend: 'deskdive' });
    expect(other?.env.CC_SESSION_KEY).not.toBe(a?.env.CC_SESSION_KEY);
  });

  test('a capability is replaced once an hour old, well before its two hour expiry', () => {
    const realNow = Date.now;
    try {
      const first = computerControlSpawnSpec('s', id('reuse-3'), { computerBackend: 'deskdive' });
      Date.now = () => realNow() + 59 * 60_000;
      expect(computerControlSpawnSpec('s', id('reuse-3'), { computerBackend: 'deskdive' })?.env.CC_SESSION_KEY).toBe(first?.env.CC_SESSION_KEY);
      Date.now = () => realNow() + 61 * 60_000;
      expect(computerControlSpawnSpec('s', id('reuse-3'), { computerBackend: 'deskdive' })?.env.CC_SESSION_KEY).not.toBe(first?.env.CC_SESSION_KEY);
    } finally {
      Date.now = realNow;
    }
  });
});

describe('new session backend row', () => {
  // Same throwaway-HOME child as above: /api/session/new writes this row under the draft turn id.
  test('a draft turn id is found by the spawn-time lookup', async () => {
    const { mkdtempSync, rmSync } = await import('node:fs');
    const { tmpdir } = await import('node:os');
    const { join } = await import('node:path');
    const { spawnSync } = await import('node:child_process');
    const home = mkdtempSync(join(tmpdir(), 'cb-'));
    const code = `
      import { setScopedSessionSettings, findSessionSettings } from ${JSON.stringify(join(__dirname, 'session-settings'))};
      setScopedSessionSettings({ provider: 'codex', providerHomeKey: 'h', sessionId: 'draft:turn-1' }, { computerControl: true, computerBackend: 'openai' });
      console.log(findSessionSettings('codex', 'draft:turn-1').computerBackend);`;
    try {
      const run = spawnSync(process.execPath, ['-e', code], { env: { ...process.env, HOME: home, CORTEX_PROJECT_DIR: home, CORTEX_SHARED_STATE_DIR: home }, cwd: home, encoding: 'utf8' });
      expect(run.stdout.trim().split('\n').pop()).toBe('openai');
    } finally {
      rmSync(home, { recursive: true, force: true });
    }
  });
});
