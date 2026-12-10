import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { deleteClaudeSessionArtifacts } from '../lib/engines/claude';

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'cortex-claude-session-cleanup-'));
const outside = fs.mkdtempSync(path.join(os.tmpdir(), 'cortex-claude-session-outside-'));
try {
  const sessionId = '11111111-1111-4111-8111-111111111111';
  const siblingId = '22222222-2222-4222-8222-222222222222';
  const transcript = path.join(root, `${sessionId}.jsonl`);
  const sidecar = path.join(root, sessionId);
  fs.writeFileSync(transcript, '{}\n');
  fs.mkdirSync(path.join(sidecar, 'tool-results'), { recursive: true });
  fs.writeFileSync(path.join(sidecar, 'tool-results', 'simulator.jpg'), 'fixture');
  fs.mkdirSync(path.join(root, siblingId));
  fs.mkdirSync(path.join(root, 'memory'));
  deleteClaudeSessionArtifacts(transcript, sessionId);
  assert.equal(fs.existsSync(transcript), false);
  assert.equal(fs.existsSync(sidecar), false);
  assert.equal(fs.existsSync(path.join(root, siblingId)), true);
  assert.equal(fs.existsSync(path.join(root, 'memory')), true);

  const linkedId = '33333333-3333-4333-8333-333333333333';
  const linkedTranscript = path.join(root, `${linkedId}.jsonl`);
  const sentinel = path.join(outside, 'sentinel');
  fs.writeFileSync(linkedTranscript, '{}\n');
  fs.writeFileSync(sentinel, 'keep');
  fs.symlinkSync(outside, path.join(root, linkedId));
  deleteClaudeSessionArtifacts(linkedTranscript, linkedId);
  assert.equal(fs.existsSync(sentinel), true, 'sidecar cleanup must not follow a replacement symlink');
  assert.equal(fs.existsSync(path.join(root, linkedId)), false);
} finally {
  fs.rmSync(root, { recursive: true, force: true });
  fs.rmSync(outside, { recursive: true, force: true });
}

console.log('Claude session cleanup verified: transcript plus exact tool-result sidecar, sibling/memory preservation, symlink non-following.');
