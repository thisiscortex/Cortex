import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { ENGINE_KINDS } from '@/lib/engines/types';
import {
  SESSION_RENAME_CAN_RESET,
  SESSION_RENAME_STRATEGIES,
  SESSION_RENAME_USES_DISPLAY_STORE,
} from '@/lib/session-rename';
import { appendClaudeSessionTitle, readSessionTitle } from '@/lib/sessions';

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'cortex-session-rename-'));
try {
  assert.deepEqual(Object.keys(SESSION_RENAME_STRATEGIES).sort(), [...ENGINE_KINDS].sort());
  assert.deepEqual(Object.keys(SESSION_RENAME_CAN_RESET).sort(), [...ENGINE_KINDS].sort());
  assert.deepEqual(Object.keys(SESSION_RENAME_USES_DISPLAY_STORE).sort(), [...ENGINE_KINDS].sort());
  assert.throws(() => SESSION_RENAME_STRATEGIES.codex({ provider: 'codex', slug: 'slug', sessionId: 'session', name: null }), /cannot be reset/);
  assert.throws(() => SESSION_RENAME_STRATEGIES.meta({ provider: 'meta', slug: 'slug', sessionId: 'session', name: null }), /cannot be reset/);

  const projects = path.join(root, 'projects');
  const slug = '-fixture-project';
  const sessionId = 'session-1';
  const dir = path.join(projects, slug);
  const transcript = path.join(dir, `${sessionId}.jsonl`);
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(transcript, `${JSON.stringify({ type: 'ai-title', aiTitle: 'Generated title', sessionId })}\n`);

  appendClaudeSessionTitle(slug, sessionId, 'Chosen title', projects);
  assert.equal(readSessionTitle(transcript), 'Chosen title');
  appendClaudeSessionTitle(slug, sessionId, '', projects);
  assert.equal(readSessionTitle(transcript), 'Generated title');

  const lines = fs.readFileSync(transcript, 'utf8').trim().split('\n').map((line) => JSON.parse(line));
  assert.deepEqual(lines.at(-2), { type: 'custom-title', customTitle: 'Chosen title', sessionId });
  assert.deepEqual(lines.at(-1), { type: 'custom-title', customTitle: '', sessionId });
  console.log('session renames: ok');
} finally {
  fs.rmSync(root, { recursive: true, force: true });
}
