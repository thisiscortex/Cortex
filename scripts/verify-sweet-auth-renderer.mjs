// Manual real-renderer gate: run with Bun, open the printed loopback URL in a
// browser, and read /results. This fixture never accesses the user's session.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
const root = path.resolve(import.meta.dirname, '..');
const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'sweet-auth-renderer-'));
const build = await Bun.build({
  entrypoints: [path.join(root, 'scripts/sweet-auth-renderer.tsx')], outdir: scratch, target: 'browser', format: 'esm',
  define: { 'process.env.NODE_ENV': '"production"' },
  plugins: [{ name: 'optional-baseline', setup(builder) {
    const ref = process.env.SWEET_AUTH_FIXTURE_BASELINE_REF;
    if (ref) builder.onLoad({ filter: /useSweetAuthSync\.ts$/ }, () => ({
      loader: 'ts', contents: execFileSync('git', ['show', `${ref}:app/sweet-wallet-dashboard/useSweetAuthSync.ts`], { cwd: root, encoding: 'utf8' }),
    }));
  } }, { name: 'fixture-images', setup(builder) {
    builder.onResolve({ filter: /^next\/image$/ }, () => ({ path: 'image', namespace: 'fixture' }));
    builder.onLoad({ filter: /.*/, namespace: 'fixture' }, () => ({ loader: 'jsx', contents: 'export default function Image() { return null; }' }));
  } }],
});
if (!build.success) throw new Error(build.logs.map(String).join('\n'));
let result = null;
const stylesheet = build.outputs.find(output => output.path.endsWith('.css'));
const html = `<!doctype html><html><head><meta charset="utf-8"><title>Sweet auth renderer verification</title>${stylesheet ? `<link rel="stylesheet" href="/${path.basename(stylesheet.path)}">` : ''}</head><body><h1>Sweet auth renderer verification</h1><pre id="results">Running…</pre><div id="fixture"></div><script type="module" src="/sweet-auth-renderer.js"></script></body></html>`;
const server = Bun.serve({ hostname: '127.0.0.1', port: Number(process.env.SWEET_AUTH_FIXTURE_PORT || 39074),
  async fetch(request) {
    const url = new URL(request.url);
    if (url.pathname === '/results') {
      if (request.method === 'POST') { result = await request.json(); console.log(JSON.stringify(result)); }
      return Response.json(result || { pending: true });
    }
    if (url.pathname === '/') return new Response(html, { headers: { 'content-type': 'text/html' } });
    const name = path.basename(url.pathname);
    const artifact = build.outputs.find(output => path.basename(output.path) === name);
    return artifact ? new Response(Bun.file(artifact.path)) : new Response('Not found', { status: 404 });
  },
});
console.log(`Open http://127.0.0.1:${server.port}/ (fixture only)`);
function stop() { server.stop(true); fs.rmSync(scratch, { recursive: true, force: true }); process.exit(0); }
process.on('SIGTERM', stop);
process.on('SIGINT', stop);
