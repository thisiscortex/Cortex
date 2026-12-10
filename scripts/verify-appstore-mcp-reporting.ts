import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'cortex-mcp-reporting-'));
process.env.CORTEX_APPS_ROOT = path.join(root, 'apps');

async function main(): Promise<void> {
  const { startHostBridge } = await import('../lib/appstore/host-bridge/server');
  const { currentAppRecord } = await import('../lib/self-debug/feature-store');
  const bridge = await startHostBridge({ appId: 'rea', permissions: ['errors:report'] });
  const call = (params: Record<string, unknown>) => new Promise<{ status: number; body: any }>((resolve, reject) => {
    const payload = JSON.stringify({ method: 'errors.report', params });
    const request = http.request({ socketPath: bridge.grant.endpoint, path: '/v1/call', method: 'POST', headers: {
      'content-type': 'application/json', 'content-length': Buffer.byteLength(payload),
      'x-cortex-host-token': bridge.grant.token,
    } }, (response) => {
      const chunks: Buffer[] = [];
      response.on('data', (chunk) => chunks.push(chunk));
      response.on('end', () => resolve({ status: response.statusCode ?? 0, body: JSON.parse(Buffer.concat(chunks).toString('utf8')) }));
    });
    request.on('error', reject);
    request.end(payload);
  });
  try {
    const canary = await call({ code: 'mcp_runtime_failed', provider: 'codex', message: 'PRIVATE_CANARY' });
    assert.equal(canary.status, 400, 'Unknown/free-form reporting fields must fail closed.');
    assert.equal(currentAppRecord('rea'), undefined, 'Rejected content must not create diagnostic evidence.');
    const accepted = await call({ code: 'mcp_runtime_failed', provider: 'codex' });
    assert.equal(accepted.status, 200);
    assert.deepEqual(accepted.body, { ok: true, result: { accepted: true } });
    const record = currentAppRecord('rea');
    assert(record?.state === 'failed' && record.timeline.some((stage) => stage.facts.source === 'app_mcp'
      && stage.facts.provider === 'codex' && stage.facts.code === 'mcp_runtime_failed'));
    assert.doesNotMatch(JSON.stringify(record), /PRIVATE_CANARY|prompt|toolArgs|stderr|stack/i);
    console.log(`verify:appstore-mcp-reporting-runtime OK — ${process.platform}/${process.arch} Node ${process.versions.node}, real host transport and self-debug readback passed.`);
  } finally {
    await bridge.close();
  }
}

main().finally(() => fs.rmSync(root, { recursive: true, force: true }));
