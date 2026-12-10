import { NextResponse } from 'next/server';
import { acquireAntigravityMcpConfig } from '@/lib/antigravity-mcp-config-lock';
import { CORTEX_DATA_DIR } from '@/lib/paths';
import path from 'node:path';
import fs from 'node:fs';
import { randomUUID } from 'node:crypto';
// The same reviewed installer serves the native skill and host workflow.
// @ts-ignore JavaScript workflow owns runtime schema validation.
import { installBundle, validateRecipe } from '@/scripts/mcp-creator/skills/mcp-creator/scripts/install-bundle.mjs';
// @ts-ignore Runtime ownership validation belongs to the shared JS workflow.
import { removeBundle } from '@/scripts/mcp-creator/skills/mcp-creator/scripts/remove-bundle.mjs';
import { invalidateNativeSkillsCache } from '@/lib/skills';
import { retireAppServerPoolAfterSignOut } from '@/lib/engines/codex-app-server';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
const host = globalThis as typeof globalThis & { __cortexBundleJobs?: Map<string, { status: string; result?: unknown; error?: string }> };
const jobs = host.__cortexBundleJobs ??= new Map();
function trusted(req: Request) {
  const url = new URL(req.url), origin = req.headers.get('origin');
  let browserOrigin: URL;
  try { browserOrigin = new URL(origin || ''); } catch { return false; }
  const loopback = (host: string) => ['127.0.0.1', 'localhost', '[::1]'].includes(host);
  // Next standalone may reconstruct 127.0.0.1 requests with localhost. Both
  // ends must still be loopback on the exact same protocol and port.
  return loopback(url.hostname) && loopback(browserOrigin.hostname)
    && browserOrigin.protocol === url.protocol && browserOrigin.port === url.port
    && req.headers.get('x-cortex-skill-install') === '1';
}
export async function POST(req: Request) {
  if (!trusted(req)) return NextResponse.json({ error: 'Install must be requested from Cortex with explicit install intent.' }, { status: 403 });
  try {
    const text = await req.text();
    if (Buffer.byteLength(text) > 128 * 1024) return NextResponse.json({ error: 'Recipe too large' }, { status: 413 });
    const body = JSON.parse(text);
    const removing = body.action === 'remove';
    if (removing && !/^[a-z][a-z0-9_-]{0,47}$/.test(body.name || '')) throw new Error('Invalid bundle name');
    const recipe = removing ? null : validateRecipe(body);
    const id = randomUUID();
    jobs.set(id, { status: 'queued' });
    // Return before acquiring the native configuration lease. An initiating
    // Antigravity turn must finish so its temporary config is restored first.
    void (async () => {
      const release = await acquireAntigravityMcpConfig();
      try {
        jobs.set(id, { status: 'running' });
        const options = { root: path.join(CORTEX_DATA_DIR, 'skill-bundles') };
        const result = removing ? await removeBundle(body.name, options) : await installBundle(recipe, options);
        invalidateNativeSkillsCache();
        // Same drain-safe retirement as account refresh: idle clients close,
        // active turns finish, and new sessions get the updated MCP inventory.
        await retireAppServerPoolAfterSignOut();
        jobs.set(id, { status: result.status, result });
      } catch (error) { jobs.set(id, { status: 'failed', error: error instanceof Error ? error.message : 'Install failed' }); }
      finally { release(); }
    })();
    return NextResponse.json({ id, status: 'queued', note: 'Finish the initiating turn if Antigravity is active, then poll this job.' }, { status: 202 });
  } catch (error) { return NextResponse.json({ error: error instanceof Error ? error.message : 'Invalid recipe' }, { status: 400 }); }
}
export async function GET(req: Request) {
  const params = new URL(req.url).searchParams;
  if (params.has('name')) {
    const name = params.get('name') || '';
    if (!/^[a-z][a-z0-9_-]{0,47}$/.test(name)) return NextResponse.json({ error: 'Invalid bundle name' }, { status: 400 });
    try {
      const file = path.join(CORTEX_DATA_DIR, 'skill-bundles', name + '.receipt.json');
      if (fs.lstatSync(file).isSymbolicLink()) throw new Error('Invalid receipt');
      return NextResponse.json(JSON.parse(fs.readFileSync(file, 'utf8')), { headers: { 'Cache-Control': 'no-store' } });
    } catch { return NextResponse.json({ error: 'Receipt not found' }, { status: 404 }); }
  }
  const id = params.get('id') || '';
  const job = jobs.get(id);
  return NextResponse.json(job || { error: 'Job not found; inspect the durable bundle receipt after a host restart.' }, { status: job ? 200 : 404, headers: { 'Cache-Control': 'no-store' } });
}
