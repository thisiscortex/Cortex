// @ts-nocheck -- Bun's snapshot test globals are intentionally outside the production tsconfig.
import { afterEach, describe, expect, test } from 'bun:test';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  McpAgentToolError,
  cancelPendingMcpChange,
  claimPendingMcpChangeForCard,
  claimPendingMcpChangeForChat,
  createMcpChangeSummary,
  mcpAvailabilityNote,
  parseMcpAgentArguments,
  preparePendingMcpChange,
  redactMcpCliError,
  redactMcpServer,
  resetMcpAgentManagementForTests,
} from './mcp-agent-management';
import { addMcpServer } from './mcp';

const NOW = Date.parse('2026-11-18T03:00:00.000Z');
const SECRET = 'mcp-secret-value-that-must-never-escape';

afterEach(() => resetMcpAgentManagementForTests());

describe('MCP agent argument and response safety', () => {
  test('validates the exact phase-one schemas without coercion', () => {
    expect(parseMcpAgentArguments('mcp_list', { refresh: true })).toEqual({ refresh: true });
    expect(parseMcpAgentArguments('mcp_remove', { name: 'github' })).toEqual({ name: 'github' });
    expect(parseMcpAgentArguments('mcp_confirm', { pendingId: 'mcp_pending_abc' })).toEqual({ pendingId: 'mcp_pending_abc' });
    expect(parseMcpAgentArguments('mcp_cancel', { pendingId: 'mcp_pending_abc' })).toEqual({ pendingId: 'mcp_pending_abc' });
    expect(parseMcpAgentArguments('mcp_add', {
      name: 'github', transport: 'stdio', command: 'npx', args: ['-y', '@example/server'],
      env: { GITHUB_TOKEN: SECRET },
    })).toEqual({
      name: 'github', transport: 'stdio', command: 'npx', args: ['-y', '@example/server'],
      env: { GITHUB_TOKEN: SECRET },
    });
    expect(parseMcpAgentArguments('mcp_add', {
      name: 'remote', transport: 'http', url: 'https://example.test/mcp',
    })).toEqual({ name: 'remote', transport: 'http', url: 'https://example.test/mcp' });

    for (const [tool, input] of [
      ['mcp_list', { refresh: 'yes' }],
      ['mcp_list', { extra: true }],
      ['mcp_remove', { name: '' }],
      ['mcp_confirm', { pendingId: '', extra: 1 }],
      ['mcp_add', { name: 'bad name', transport: 'stdio', command: 'node' }],
      ['mcp_add', { name: 'x', transport: 'stdio', command: 'node', url: 'https://example.test' }],
      ['mcp_add', { name: 'x', transport: 'http', url: 'file:///tmp/x' }],
      ['mcp_add', { name: 'x', transport: 'stdio', command: 'node', env: { 'BAD-KEY': 'x' } }],
      ['mcp_add', { name: 'x', transport: 'stdio', command: 'node', args: [1] }],
    ] as const) {
      expect(() => parseMcpAgentArguments(tool, input)).toThrow(McpAgentToolError);
    }
  });

  test('returns bounded server DTOs and never returns env values', () => {
    const source = {
      name: 'github', transport: 'stdio' as const, command: 'npx -y @example/server',
      status: 'connected' as const, provider: 'codex' as const, removable: true,
      pluginId: undefined, managedBy: undefined,
      env: { GITHUB_TOKEN: SECRET }, extra: SECRET,
    };
    const redacted = redactMcpServer(source);
    expect(redacted).toEqual({
      name: 'github', transport: 'stdio', command: 'npx -y @example/server',
      status: 'connected', provider: 'codex', removable: true,
    });
    expect(JSON.stringify(redacted)).not.toContain(SECRET);
  });

  test('uses one redacted summary for approval-card and chat channels', () => {
    const summary = createMcpChangeSummary('codex', {
      op: 'add',
      input: {
        name: 'github', transport: 'stdio', command: '/path with spaces/node',
        args: ['--flag', 'value with spaces'], env: { GITHUB_TOKEN: SECRET, ORG: 'private-org' },
      },
    });
    expect(summary).toEqual({
      title: 'Add MCP server "github"?',
      target: '"/path with spaces/node" --flag "value with spaces"',
      targetKind: 'command',
      env: [{ key: 'GITHUB_TOKEN', value: '••••' }, { key: 'ORG', value: '••••' }],
      scope: 'This change applies to every Codex chat, not only this one.',
    });
    expect(JSON.stringify(summary)).not.toContain(SECRET);
    expect(JSON.stringify(summary)).not.toContain('private-org');
  });

  test('redacts provider CLI failures with both stdio and JSON env values', () => {
    const stdio = redactMcpCliError(new Error(`command failed: --env TOKEN=${SECRET}`), [SECRET]);
    const claude = redactMcpCliError(new Error(`add-json failed ${JSON.stringify({ env: { TOKEN: SECRET } })}`), [SECRET]);
    expect(stdio.message).not.toContain(SECRET);
    expect(claude.message).not.toContain(SECRET);
    expect(stdio.message).toContain('••••');
    expect(claude.message).toContain('••••');
  });

  test('the real provider CLI wrapper redacts env values echoed in stderr', () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'cortex-mcp-agent-redaction-'));
    const js = path.join(root, 'echo-argv.js');
    fs.writeFileSync(js, 'process.stderr.write(process.argv.slice(2).join(" ")); process.exit(1);\n');
    const cli = process.platform === 'win32' ? path.join(root, 'fake.cmd') : path.join(root, 'fake');
    if (process.platform === 'win32') {
      fs.writeFileSync(cli, `@"${process.execPath}" "${js}" %*\r\n`);
    } else {
      fs.writeFileSync(cli, `#!${process.execPath}\nprocess.stderr.write(process.argv.slice(2).join(" ")); process.exit(1);\n`);
      fs.chmodSync(cli, 0o755);
    }
    const before = { CODEX_BIN: process.env.CODEX_BIN, CLAUDE_BIN: process.env.CLAUDE_BIN };
    process.env.CODEX_BIN = cli;
    process.env.CLAUDE_BIN = cli;
    try {
      for (const provider of ['codex', 'claude'] as const) {
        let message = '';
        try {
          addMcpServer(provider, {
            name: 'redaction_fixture', transport: 'stdio', command: 'node', env: { TOKEN: SECRET },
          });
        } catch (error) {
          message = error instanceof Error ? error.message : String(error);
        }
        expect(message).not.toContain(SECRET);
        expect(message).toContain('••••');
      }
    } finally {
      if (before.CODEX_BIN === undefined) delete process.env.CODEX_BIN; else process.env.CODEX_BIN = before.CODEX_BIN;
      if (before.CLAUDE_BIN === undefined) delete process.env.CLAUDE_BIN; else process.env.CLAUDE_BIN = before.CLAUDE_BIN;
      fs.rmSync(root, { recursive: true, force: true });
    }
  });
});

describe('pending MCP mutation state', () => {
  const add = (name: string) => ({
    provider: 'codex' as const,
    sessionId: 'session-a',
    change: { op: 'add' as const, input: { name, transport: 'stdio' as const, command: 'node' } },
  });

  test('reuses identical requests and invalidates changed input', () => {
    const first = preparePendingMcpChange(add('one'), NOW);
    const retry = preparePendingMcpChange(add('one'), NOW + 1);
    const changed = preparePendingMcpChange(add('two'), NOW + 2);
    expect(retry.id).toBe(first.id);
    expect(changed.id).not.toBe(first.id);
    expect(() => claimPendingMcpChangeForCard(first.id, 'session-a', 'codex', NOW + 3)).toThrow(/not found|expired/i);
    expect(claimPendingMcpChangeForCard(changed.id, 'session-a', 'codex', NOW + 3).change.input.name).toBe('two');
  });

  test('chat confirmation requires a later user-initiated turn and applies once', () => {
    const pending = preparePendingMcpChange(add('one'), NOW);
    expect(() => claimPendingMcpChangeForChat({
      pendingId: pending.id, sessionId: 'session-a', provider: 'codex', turnStartedAt: NOW, initiatedByUser: true, now: NOW + 1,
    })).toThrow(/new user message/i);
    expect(() => claimPendingMcpChangeForChat({
      pendingId: pending.id, sessionId: 'session-a', provider: 'codex', turnStartedAt: NOW + 2, initiatedByUser: false, now: NOW + 3,
    })).toThrow(/new user message/i);
    expect(() => claimPendingMcpChangeForChat({
      pendingId: pending.id, sessionId: 'session-b', provider: 'codex', turnStartedAt: NOW + 2, initiatedByUser: true, now: NOW + 3,
    })).toThrow(/not found|session/i);
    expect(() => claimPendingMcpChangeForChat({
      pendingId: pending.id, sessionId: 'session-a', provider: 'claude', turnStartedAt: NOW + 2, initiatedByUser: true, now: NOW + 3,
    })).toThrow(/not found|session/i);

    const claimed = claimPendingMcpChangeForChat({
      pendingId: pending.id, sessionId: 'session-a', provider: 'codex', turnStartedAt: NOW + 2, initiatedByUser: true, now: NOW + 3,
    });
    expect(claimed.id).toBe(pending.id);
    expect(() => claimPendingMcpChangeForChat({
      pendingId: pending.id, sessionId: 'session-a', provider: 'codex', turnStartedAt: NOW + 4, initiatedByUser: true, now: NOW + 5,
    })).toThrow(/not found|expired/i);
  });

  test('expired and cancelled changes are unusable', () => {
    const expired = preparePendingMcpChange(add('old'), NOW);
    expect(() => claimPendingMcpChangeForChat({
      pendingId: expired.id, sessionId: 'session-a', provider: 'codex', turnStartedAt: NOW + 11 * 60_000,
      initiatedByUser: true, now: NOW + 11 * 60_000,
    })).toThrow(/expired/i);
    const cancelled = preparePendingMcpChange(add('cancelled'), NOW);
    expect(cancelPendingMcpChange(cancelled.id, 'session-a', 'codex', NOW + 1)).toBe(true);
    expect(cancelPendingMcpChange(cancelled.id, 'session-a', 'codex', NOW + 2)).toBe(false);
  });

  test('provider notes do not overclaim hot reload', () => {
    expect(mcpAvailabilityNote('claude')).toMatch(/next message/i);
    expect(mcpAvailabilityNote('codex')).toMatch(/new chat|restart/i);
    expect(mcpAvailabilityNote('meta')).toMatch(/new chat|restart/i);
  });
});
