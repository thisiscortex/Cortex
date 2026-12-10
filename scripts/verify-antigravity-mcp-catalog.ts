import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import https from 'node:https';
import { execFileSync } from 'node:child_process';
import { projectAntigravityCatalog, readAntigravityDesktopCatalog } from '../lib/antigravity-mcp-catalog';
import { GET } from '../app/api/mcp/antigravity/catalog/route';

const fixture = { plugins: [
  { id: 'installed-server', title: 'Cloud Audit Manager', description: 'Audit projects.', remote: { template: { serverUrl: 'https://host/?key=secret-value', headers: { Authorization: 'secret-value' } } }, link: 'https://cloud.google.com/audit-manager' },
  { id: 'windsor', title: 'Windsor.ai', description: 'Marketing analytics.', link: 'https://windsor.ai/docs' },
  { id: 'bad-link', title: 'Bad link', link: 'javascript:alert(1)' },
  { id: 'credentials', title: 'Credentials', link: 'https://user:secret-value@host/' },
  { id: 'query', title: 'Query', link: 'https://host/?token=secret-value' },
  { id: 'installed-server', title: 'Duplicate' },
  { id: '../unsafe', title: 'Unsafe' },
  null,
] };
const entries = projectAntigravityCatalog(fixture, new Set(['installed-server']));
assert.equal(entries.length, 5);
assert.equal(entries[0].installed, true);
assert.equal(entries[1].installed, false);
assert.equal(entries[1].link, 'https://windsor.ai/docs');
assert.ok(entries.slice(2).every((entry) => !entry.link));
assert.ok(!JSON.stringify(entries).includes('secret-value'));
assert.throws(() => projectAntigravityCatalog({}, new Set()), /Could not load/);
assert.deepEqual(projectAntigravityCatalog({ plugins: [] }, new Set()), []);

// Exercise actual TLS transport against an isolated server, never native state.
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'antigravity-store-'));
let server: https.Server | undefined;
try {
  execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-keyout', path.join(root, 'key.pem'), '-out', path.join(root, 'cert.pem'), '-days', '1', '-subj', '/CN=localhost'], { stdio: 'ignore' });
  let mode: 'ok' | 'redirect' | 'broken' | 'large' = 'ok';
  server = https.createServer({ key: fs.readFileSync(path.join(root, 'key.pem')), cert: fs.readFileSync(path.join(root, 'cert.pem')) }, async (req, res) => {
    assert.equal(req.url, '/exa.language_server_pb.LanguageServerService/GetAvailableCascadePlugins');
    assert.equal(req.method, 'POST');
    assert.equal(req.headers['x-codeium-csrf-token'], 'fixture-csrf');
    let body = '';
    for await (const chunk of req) body += chunk;
    assert.deepEqual(JSON.parse(body), { os: process.platform, searchQuery: 'windsor' });
    if (mode === 'redirect') { res.writeHead(302, { Location: 'https://example.com/private' }); res.end(); }
    else if (mode === 'broken') res.end('private-secret invalid JSON');
    else if (mode === 'large') res.end('x'.repeat(2 * 1024 * 1024 + 1));
    else res.end(JSON.stringify(fixture));
  });
  await new Promise<void>((resolve) => server!.listen(0, '127.0.0.1', resolve));
  const port = (server.address() as { port: number }).port;
  assert.deepEqual(await readAntigravityDesktopCatalog(port, 'fixture-csrf', 'windsor'), fixture);
  for (const next of ['redirect', 'broken', 'large'] as const) {
    mode = next;
    await assert.rejects(readAntigravityDesktopCatalog(port, 'fixture-csrf', 'windsor'), (error: Error) => error.message === 'Could not load the Antigravity MCP Store.');
  }
  const oversized = await GET(new Request(`http://localhost/api/mcp/antigravity/catalog?q=${'x'.repeat(201)}`));
  assert.equal(oversized.status, 400);
  const descriptor = Object.getOwnPropertyDescriptor(process, 'platform')!;
  try {
    Object.defineProperty(process, 'platform', { ...descriptor, value: 'unsupported-test-platform' });
    const unavailable = await GET(new Request('http://localhost/api/mcp/antigravity/catalog'));
    assert.equal(unavailable.status, 503);
    assert.equal((await unavailable.json()).code, 'desktop_unavailable');
    assert.equal(unavailable.headers.get('cache-control'), 'no-store');
  } finally { Object.defineProperty(process, 'platform', descriptor); }
  console.log('Antigravity Store projection, TLS boundary, response limits and route checks passed.');
} finally {
  await new Promise<void>((resolve) => server ? server.close(() => resolve()) : resolve());
  fs.rmSync(root, { recursive: true, force: true });
}
