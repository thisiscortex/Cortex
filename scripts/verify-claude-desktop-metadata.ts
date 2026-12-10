import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { resolveClaudeDesktopSession } from '../lib/external-session/claude-desktop-metadata';
import { cwdToSlug } from '../lib/sessions';

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'cortex-desktop-metadata-'));
const id = '492348d6-4e95-4b1e-af1d-c9a09190b2e0';
const desktopId = 'local_de9d10cb-8a9d-4b99-a5ab-fef24d5a2f3e';
const cwd = path.join(root, 'workspace-with-hyphens');
const slug = cwdToSlug(cwd);
const projectsRoot = path.join(root, 'projects');
const metadataRoot = path.join(root, 'desktop');
const folder = path.join(metadataRoot, '00000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-000000000002');
const file = path.join(folder, `${desktopId}.json`);
const options = { projectsRoot, metadataRoot, platform: 'darwin' as const };
const write = (changes: Record<string, unknown> = {}) => fs.writeFileSync(file, JSON.stringify({
  sessionId: desktopId, cliSessionId: id, cwd, latestUserFrameAt: 1, toolSurfaceSnapshot: { appRunId: 'run-a' }, ...changes,
}));
try {
  fs.mkdirSync(path.join(projectsRoot, slug), { recursive: true });
  fs.mkdirSync(folder, { recursive: true });
  fs.writeFileSync(path.join(projectsRoot, slug, `${id}.jsonl`), '{}\n');
  write();
  const original = resolveClaudeDesktopSession(slug, id, options)!;
  assert.equal(original.desktopSessionId, desktopId);
  assert.equal(resolveClaudeDesktopSession(slug, id, options)?.generation, original.generation);
  write({ latestUserFrameAt: 2 });
  assert.notEqual(resolveClaudeDesktopSession(slug, id, options)?.generation, original.generation, 'a new user frame invalidates control receipts');
  assert.equal(resolveClaudeDesktopSession(`${slug}-wrong`, id, options), null);
  assert.equal(resolveClaudeDesktopSession('../escape', id, options), null);
  assert.equal(resolveClaudeDesktopSession(slug, id, { ...options, platform: 'win32' }), null);
  write({ cwd: `${cwd}-different` }); assert.equal(resolveClaudeDesktopSession(slug, id, options), null);
  write({ isArchived: true }); assert.equal(resolveClaudeDesktopSession(slug, id, options), null);
  write({ sessionId: 'wrong' }); assert.equal(resolveClaudeDesktopSession(slug, id, options), null);
  write();
  const second = path.join(metadataRoot, '00000000-0000-0000-0000-000000000003'); fs.mkdirSync(second);
  fs.copyFileSync(file, path.join(second, `${desktopId}.json`));
  assert.equal(resolveClaudeDesktopSession(slug, id, options), null, 'ambiguous Desktop homes must never authorize a control');
  fs.rmSync(second, { recursive: true });
  fs.renameSync(file, `${file}.original`); fs.symlinkSync(`${file}.original`, file);
  assert.equal(resolveClaudeDesktopSession(slug, id, options), null, 'symlinked metadata is not identity authority');
  console.log('Claude Desktop metadata: exact identities, generation, ambiguity, archive and path boundaries passed.');
} finally { fs.rmSync(root, { recursive: true, force: true }); }
