import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const state = fs.mkdtempSync(path.join(os.tmpdir(), 'cortex-kg-bootstrap-'));
process.env.CORTEX_PROJECT_DIR = state;
try {
  const { saveSettings, loadSettings } = await import('../lib/settings');
  saveSettings({ ...loadSettings(), knowledgeGraphInitialBuildDone: true });
  const { POST } = await import('../app/api/knowledge-graph/bootstrap/route');
  const post = async (query: string) => (await POST(new Request(`http://localhost/api/knowledge-graph/bootstrap${query}`, { method: 'POST' }))).json();

  const full = await post('');
  assert.equal(full.reason, 'already_done');
  assert.ok(full.status, 'the Knowledge Graph app still receives its status');

  const startup = await post('?omitStatus=1');
  assert.deepEqual(startup, { ran: false, reason: 'already_done' }, 'the startup kick must not parse the vault');
  console.log('Knowledge graph bootstrap verification passed.');
} finally {
  fs.rmSync(state, { recursive: true, force: true });
}
