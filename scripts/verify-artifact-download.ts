import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { renderToStaticMarkup } from 'react-dom/server';
import { resolveSandboxCsvArtifact } from '../lib/artifact-download';
import { formatText } from '../components/format';
import { GET } from '../app/api/artifact-download/route';

const temporary = fs.mkdtempSync(path.join(os.homedir(), '.cortex-artifact-download-'));
const csv = path.join(temporary, 'researched-members.csv');

try {
  fs.writeFileSync(csv, 'name,linkedin\nJane,https://www.linkedin.com/in/jane\n', { encoding: 'utf8', mode: 0o600 });
  const artifact = resolveSandboxCsvArtifact(csv);
  assert.equal(artifact.filename, 'researched-members.csv');
  assert.equal(artifact.file, fs.realpathSync(csv));
  assert.throws(() => resolveSandboxCsvArtifact('/etc/hosts'), /supported CSV/);
  assert.throws(() => resolveSandboxCsvArtifact('/etc/hosts.csv'), /not available|outside Cortex/);

  const response = await GET(new Request(`http://localhost/api/artifact-download?path=${encodeURIComponent(csv)}`));
  assert.equal(response.status, 200);
  assert.equal(response.headers.get('content-type'), 'text/csv; charset=utf-8');
  assert.equal(response.headers.get('content-disposition'), 'attachment; filename="researched-members.csv"');
  assert.equal(await response.text(), fs.readFileSync(csv, 'utf8'));

  const rendered = renderToStaticMarkup(formatText(`[Download the CSV](sandbox:${csv})`));
  assert.match(rendered, /href="\/api\/artifact-download\?path=/);
  assert.match(rendered, /download="researched-members\.csv"/);
  assert.doesNotMatch(rendered, /href="sandbox:/);
} finally {
  fs.rmSync(temporary, { recursive: true, force: true });
}

console.log('Artifact download verification passed');
