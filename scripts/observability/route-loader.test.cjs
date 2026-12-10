'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const ts = require('typescript');
const { transform } = require('./route-loader.cjs');
test('route instrumentation preserves config exports and parameters and handles function/const exports', () => {
  const source = `export const runtime='nodejs'; export const dynamic='force-dynamic';\nexport async function GET(req: Request, context: unknown) { return Response.json({ok:true}); }\nexport const POST = async (req: Request) => new Response(null, {status:503});`;
  const transformed = transform(source, '/repo/app/api/session/[slug]/[sessionId]/route.ts', '/repo');
  assert.match(transformed, /export const runtime/); assert.match(transformed, /export const dynamic/);
  assert.match(transformed, /__cortexObservedRoute\(GET, "\/api\/session\/\[slug\]\/\[sessionId\]", "GET"\)/);
  const compiled = ts.transpileModule(transformed, { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS }, reportDiagnostics: true });
  assert.equal(compiled.diagnostics.length, 0);
});
test('all registered route handlers have observable exports or an explicit inventory gap', () => {
  const root = path.resolve(__dirname, '../..'); const routes = require('../../lib/observability/route-templates.json');
  const gaps = [];
  for (const route of routes) {
    const filename = path.join(root, 'app', route, 'route.ts');
    const source = fs.readFileSync(filename, 'utf8');
    const original = [...source.matchAll(/export\s+(?:async\s+)?function\s+(GET|POST|PATCH|PUT|DELETE|OPTIONS|HEAD)\b|export\s+const\s+(GET|POST|PATCH|PUT|DELETE|OPTIONS|HEAD)\b/g)];
    const transformed = transform(source, filename, root);
    for (const match of original) if (!transformed.includes(`as ${match[1] || match[2]}`)) gaps.push(`${route}:${match[1] || match[2]}`);
  }
  assert.deepEqual(gaps, []);
});
