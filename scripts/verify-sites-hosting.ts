import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { execFileSync, spawnSync } from 'node:child_process';
import type { AddressInfo } from 'node:net';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { GET as guideRoute } from '../app/api/cortex-skills/[name]/route';
import { cortexContextMcpSpawnSpec } from '../lib/cortex-context-mcp';
import { cortexSkillInlineForMessage, renderCortexSkillBody, renderCortexSurfaceCore } from '../lib/cortex-skills/registry';
import { withRuntimeMemory } from '../lib/browser-memory';
import { createNodeCliFixture } from './lib/verification-platform.mjs';
import { archivePath, bind, committedSite, init, packageSite, validate } from './sites/static-site.mjs';
import { pushSource } from './sites/publish-source.mjs';
import { analyzeToolCallLatency } from './analyze-tool-call-latency.mjs';

const origin = 'http://127.0.0.1:3100';
const nodeBin = process.env.CORTEX_SITES_VERIFY_NODE_BIN || process.execPath;
const request = 'use the Site Hosting skill to upload 1 test json to chatgpt hostsite at a random url, you pick (public url)';
for (const message of [request, '/sites-hosting upload', '/site-hosting', 'Use Sites Hosting to upload JSON', 'please use sites:sites-hosting', withRuntimeMemory(request, 'Current page: unrelated')]) {
  const inline = cortexSkillInlineForMessage(message, origin);
  assert.match(inline, /static-site\.mjs/);
  assert.match(inline, /do not call read_capability for it again/);
}
for (const message of ['Explain Site Hosting', 'https://example.com/sites-hosting', 'do not use Site Hosting', 'không dùng Site Hosting', '> use Site Hosting', '```\nuse Site Hosting\n```', withRuntimeMemory('hello', request)]) {
  assert.equal(cortexSkillInlineForMessage(message, origin), '', message);
}
assert.equal(cortexSkillInlineForMessage(request, origin, 'builder'), '');
assert.equal(cortexSkillInlineForMessage('/site-hosting-extra', origin), '');
const body = renderCortexSkillBody('sites-hosting', origin)!;
assert.ok(Buffer.byteLength(body) < 4096, `Sites guide must stay compact (${Buffer.byteLength(body)} bytes)`);
assert.match(renderCortexSurfaceCore('cortex'), /never dump ALL_TOOLS/);

const at = (ms: number) => new Date(ms).toISOString();
const timing = analyzeToolCallLatency([
  { timestamp: at(0), type: 'event_msg', payload: { type: 'task_started', turn_id: 'fixture-turn' } },
  { timestamp: at(1000), type: 'response_item', payload: { type: 'function_call', name: 'exec', call_id: 'a', arguments: 'tools.alpha({token:"secret"})' } },
  { timestamp: at(2000), type: 'response_item', payload: { type: 'custom_tool_call', name: 'exec', call_id: 'b', input: 'tools.beta({})' } },
  { timestamp: at(3000), type: 'response_item', payload: { type: 'function_call_output', call_id: 'a', output: 'secret' } },
  { timestamp: at(5000), type: 'response_item', payload: { type: 'custom_tool_call_output', call_id: 'b', output: 'Script failed' } },
  { timestamp: at(7000), type: 'event_msg', payload: { type: 'task_complete', duration_ms: 7000 } },
]);
assert.equal(timing[0].tool_calls, 2);
assert.equal(timing[0].tool_wall_seconds, 4, 'overlapping tool intervals must count once');
assert.equal(timing[0].outside_tool_seconds, 3);
assert.equal(timing[0].error_signals, 1);
assert.ok(!JSON.stringify(timing).includes('secret'));

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'cortex-sites-verifier-'));
const siteRoot = path.join(root, 'site');
const payloadPath = path.join(root, 'payload.json');
fs.writeFileSync(payloadPath, JSON.stringify({ ok: true, text: 'Français', nested: [1, false, null] }));
try {
  init(siteRoot, payloadPath);
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(siteRoot, 'dist/test.json'), 'utf8')), JSON.parse(fs.readFileSync(payloadPath, 'utf8')));
  assert.throws(() => init(siteRoot), /EEXIST/);
  bind(siteRoot, 'appgprj_fixture');
  const opaqueRoot = path.join(root, 'opaque');
  init(opaqueRoot);
  bind(opaqueRoot, 'opaque~project:fixture');
  assert.equal(validate(opaqueRoot).manifest.project_id, 'opaque~project:fixture');
  assert.throws(() => bind(siteRoot, 'appgprj_other'), /replace/);
  const manifestPath = path.join(siteRoot, '.openai/hosting.json');
  const manifest = fs.readFileSync(manifestPath, 'utf8');
  for (const config of [{ static: { directory: 'public' } }, { static: 'dist' }, { static: { directory: '../dist' } }, { static: { directory: 'dist' }, d1: {} }]) {
    fs.writeFileSync(manifestPath, JSON.stringify(config));
    assert.throws(() => validate(siteRoot));
  }
  fs.writeFileSync(manifestPath, manifest);
  const asset = path.join(siteRoot, 'dist/test.json');
  const original = fs.readFileSync(asset);
  fs.writeFileSync(asset, '{bad');
  assert.throws(() => validate(siteRoot), /Invalid JSON/);
  fs.writeFileSync(asset, original);
  for (const name of ['.env', 'secret.pem', 'credentials.json']) {
    fs.writeFileSync(path.join(siteRoot, 'dist', name), 'secret');
    assert.throws(() => validate(siteRoot), /private assets/);
    fs.unlinkSync(path.join(siteRoot, 'dist', name));
  }
  if (process.platform !== 'win32') {
    fs.symlinkSync(payloadPath, path.join(siteRoot, 'dist/linked.json'));
    assert.throws(() => validate(siteRoot), /regular files/);
    fs.unlinkSync(path.join(siteRoot, 'dist/linked.json'));
  }
  const site = validate(siteRoot);
  assert.throws(() => archivePath(site, path.join(siteRoot, 'archive.tar.gz')), /outside/);
  assert.throws(() => archivePath(site, path.join(root, 'missing/archive.tar.gz')));

  // Git is a protocol fixture; no branch, checkout, user index or remote is mutated.
  const bin = path.join(root, 'bin');
  const blobs = path.join(root, 'blobs');
  fs.mkdirSync(bin);
  for (const file of site.files) {
    fs.mkdirSync(path.dirname(path.join(blobs, file)), { recursive: true });
    fs.copyFileSync(path.join(siteRoot, file), path.join(blobs, file));
  }
  const head = 'a'.repeat(40);
  const log = path.join(root, 'git-calls.jsonl');
  const fixture = createNodeCliFixture(bin, 'git', String.raw`
    const fs = require('node:fs'), path = require('node:path');
    const a = process.argv.slice(2), root = process.env.SITES_FIXTURE_ROOT;
    fs.appendFileSync(process.env.SITES_FIXTURE_LOG, JSON.stringify({args:a, cwd:process.cwd(), hasToken:process.env.GIT_CONFIG_VALUE_0 === 'Authorization: Bearer fixture-secret'})+'\n');
    if (a[0] === 'rev-parse') console.log(a[1] === 'HEAD' ? 'a'.repeat(40) : root);
    else if (a[0] === 'ls-tree') {
      if (!fs.existsSync(path.join(process.env.SITES_FIXTURE_BLOBS, a[3]))) process.exit(1);
      console.log('100644 blob '+ 'b'.repeat(40)+'\t'+a[3]);
    } else if (a[0] === 'show') process.stdout.write(fs.readFileSync(path.join(process.env.SITES_FIXTURE_BLOBS, a[1].split(':')[1])));
    else if (a[0] === 'push' && process.env.SITES_FIXTURE_PUSH_FAIL === '1') { console.error('fixture-secret'); process.exit(1); }
    else if (!['push','check-ref-format'].includes(a[0])) process.exit(2);
  `);
  const quote = (value: string) => "'" + value.replace(/'/g, "'\\''") + "'";
  fs.writeFileSync(path.join(bin, 'git'), `#!/bin/sh\nexec ${quote(fixture.binPath)} ${quote(fixture.fixture)} "$@"\n`, { mode: 0o700 });
  const prior = { ...process.env };
  Object.assign(process.env, { PATH: `${bin}${path.delimiter}${process.env.PATH}`, SITES_FIXTURE_ROOT: siteRoot, SITES_FIXTURE_LOG: log, SITES_FIXTURE_BLOBS: blobs });
  try {
    const source = committedSite(site);
    assert.equal(source.commit, head);
    // A Site may be a subdirectory of the current checkout. ls-tree pathspecs
    // must run from the repo root; show uses an absolute commit-relative path.
    for (const file of site.files) {
      const dest = path.join(blobs, 'site', file);
      fs.mkdirSync(path.dirname(dest), { recursive: true });
      fs.copyFileSync(path.join(siteRoot, file), dest);
    }
    process.env.SITES_FIXTURE_ROOT = root;
    assert.deepEqual(committedSite(site).entries, source.entries);
    const nestedCalls = fs.readFileSync(log, 'utf8').trim().split('\n').map((line) => JSON.parse(line));
    assert.ok(nestedCalls.filter((call) => call.args[0] === 'ls-tree' && call.args.at(-1).startsWith('site/')).every((call) => fs.realpathSync(call.cwd) === fs.realpathSync(root)));
    process.env.SITES_FIXTURE_ROOT = siteRoot;
    fs.writeFileSync(asset, '{"changed":true}');
    assert.throws(() => committedSite(validate(siteRoot)), /differ from HEAD/);
    fs.writeFileSync(asset, original);
    fs.writeFileSync(path.join(siteRoot, 'dist/untracked.txt'), 'new');
    assert.throws(() => committedSite(validate(siteRoot)), /must be committed/);
    fs.unlinkSync(path.join(siteRoot, 'dist/untracked.txt'));
    const credential = { remote_url: 'https://git.example.invalid/site.git', branch: 'remote-main', token: 'fixture-secret', auth_mode: 'http_extra_header' };
    pushSource(site, source, credential);
    process.env.SITES_FIXTURE_PUSH_FAIL = '1';
    assert.throws(() => pushSource(site, source, credential), /result is unknown/);
    delete process.env.SITES_FIXTURE_PUSH_FAIL;
    assert.throws(() => pushSource(site, source, { ...credential, remote_url: 'https://user:secret@example.com/repo' }), /Invalid/);
    assert.throws(() => pushSource(site, source, { ...credential, token: 'bad\nheader' }), /Invalid/);
    const archive = path.join(root, 'site.tar.gz');
    const result = packageSite(site, source, archive);
    assert.equal(result.project_id, 'appgprj_fixture');
    assert.equal(result.commit_sha, head);
    const unpacked = path.join(root, 'unpacked');
    fs.mkdirSync(unpacked);
    execFileSync('tar', ['-xzf', archive, '-C', unpacked]);
    for (const file of site.files) assert.deepEqual(fs.readFileSync(path.join(unpacked, file)), fs.readFileSync(path.join(blobs, file)));
    assert.throws(() => packageSite(site, source, archive), /already exists/);
    const cliArchive = path.join(root, 'cli.tar.gz');
    const cli = spawnSync(nodeBin, [path.resolve('scripts/sites/publish-source.mjs'), '--directory', siteRoot, '--archive', cliArchive], {
      input: JSON.stringify({ credential }) + '\n', encoding: 'utf8', env: process.env,
    });
    assert.equal(cli.status, 0, cli.stderr);
    assert.ok(!`${cli.stdout}${cli.stderr}`.includes(credential.token));
    assert.equal(JSON.parse(cli.stdout.trim().split('\n').at(-1)!).archive, cliArchive);
    const calls = fs.readFileSync(log, 'utf8').trim().split('\n').map((line) => JSON.parse(line));
    assert.ok(calls.filter((call) => call.args[0] === 'push').every((call) => call.hasToken));
    assert.ok(!JSON.stringify(calls).includes(credential.token));
    assert.ok(calls.every((call) => !['init', 'checkout', 'switch', 'commit', 'add', 'config'].includes(call.args[0])));
  } finally {
    for (const key of Object.keys(process.env)) if (!(key in prior)) delete process.env[key];
    Object.assign(process.env, prior);
  }

  // Real stdio MCP -> actual Next guide handler, not a hardcoded guide response.
  const server = http.createServer(async (req, res) => {
    const response = await guideRoute(new Request(`http://127.0.0.1${req.url}`), { params: Promise.resolve({ name: 'sites-hosting' }) });
    res.writeHead(response.status, { 'Content-Type': 'text/markdown' });
    res.end(await response.text());
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const liveOrigin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const spec = cortexContextMcpSpawnSpec({ origin: liveOrigin, surface: 'cortex' })!;
  const client = new Client({ name: 'sites-verifier', version: '1' });
  try {
    await client.connect(new StdioClientTransport({ command: nodeBin, args: [spec.serverPath], env: { ...process.env, ...spec.env } as Record<string, string> }));
    const tools = await client.listTools();
    const reader = tools.tools.find((tool) => tool.name === 'read_capability')!;
    assert.ok(JSON.stringify(reader.inputSchema).includes('sites-hosting'));
    const response = await client.callTool({ name: 'read_capability', arguments: { name: 'sites-hosting' } });
    assert.ok(!response.isError);
    assert.match(JSON.stringify(response.content), /publish-source\.mjs/);
    assert.equal(JSON.parse(cortexContextMcpSpawnSpec({ origin: liveOrigin, surface: 'builder' })!.env.CORTEX_CAPABILITY_GUIDES).some((g: { name: string }) => g.name === 'sites-hosting'), false);
  } finally {
    await client.close();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
} finally { fs.rmSync(root, { recursive: true, force: true }); }
console.log('Sites hosting verification passed: invocation, real MCP/route, schema, archive, source policy and credential handling.');
