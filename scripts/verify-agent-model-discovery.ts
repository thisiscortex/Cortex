import assert from 'node:assert/strict';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
// @ts-expect-error Bun provides this test-only module at runtime.
import { mock } from 'bun:test';
import { newestClaudeTranscriptFiles, readLatestClaudeTranscriptModel } from '../lib/claude-model-history';

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'cortex-model-discovery-'));
const projects = path.join(root, 'projects');
const reader = path.join(root, 'reader');
fs.mkdirSync(projects);
fs.mkdirSync(reader);
const originalOpen = fsp.open;
const originalReaddir = fsp.readdir;
const originalReadFileSync = fs.readFileSync;
const originalReaddirSync = fs.readdirSync;
const originalProjectDir = process.env.CORTEX_PROJECT_DIR;
let bytesRead = 0;
let projectScans = 0;
let configuredModel = 'sonnet';
let disabledModel: string | null = null;
let accountState: Record<string, any> = {};
const settingsFile = path.join(os.homedir(), '.claude', 'settings.json');
const accountFile = path.join(os.homedir(), '.claude.json');
const record = (model: string, text = '') => JSON.stringify({ message: { model, text } });
function legacy(file: string): string | undefined {
  try {
    for (const line of originalReadFileSync(file, 'utf8').trim().split('\n').reverse()) {
      if (!line.includes('"model"')) continue;
      const model = JSON.parse(line)?.message?.model;
      if (typeof model === 'string' && model !== '<synthetic>') return model;
    }
  } catch { /* same fallback as the original implementation */ }
  return undefined;
}

try {
  fsp.open = (async (...args: Parameters<typeof originalOpen>) => {
    const handle = await originalOpen(...args);
    const read = handle.read;
    handle.read = (async (...readArgs: any[]) => {
      const result = await Reflect.apply(read, handle, readArgs);
      bytesRead += result.bytesRead;
      return result;
    }) as typeof handle.read;
    return handle;
  }) as typeof fsp.open;
  fsp.readdir = (async (...args: any[]) => {
    if (String(args[0]) === projects) projectScans++;
    return Reflect.apply(originalReaddir, fsp, args);
  }) as typeof fsp.readdir;
  fs.readdirSync = ((...args: any[]) => {
    if (String(args[0]) === projects) projectScans++;
    return Reflect.apply(originalReaddirSync, fs, args);
  }) as typeof fs.readdirSync;

  const cases = [
    '', record('claude-sonnet'), record('claude-opus') + '\n',
    '\ufeff' + record('claude-fable') + '\r\n\r\n',
    record('claude-sonnet') + '\n' + record('<synthetic>') + '\n',
    record('claude-fable-😀漢', '😀漢'.repeat(30000)) + '\n',
    record('claude-opus') + '\n' + JSON.stringify({ tool: 'x'.repeat(200000) }) + '\n',
    record('claude-opus') + '\n{"message":{"model":',
    record('claude-opus') + '\nnot-json-without-model\n',
  ];
  for (const [index, content] of cases.entries()) {
    const file = path.join(reader, `${index}.jsonl`);
    fs.writeFileSync(file, content);
    assert.equal(await readLatestClaudeTranscriptModel(file), legacy(file), `reverse-reader parity ${index}`);
  }
  assert.equal(await readLatestClaudeTranscriptModel(path.join(reader, 'missing.jsonl')), undefined);

  const large = path.join(reader, 'large.jsonl');
  fs.writeFileSync(large, '{}\n'.repeat(3_000_000) + record('claude-fable', 'latest') + '\n');
  bytesRead = 0;
  assert.equal(await readLatestClaudeTranscriptModel(large), 'claude-fable');
  assert(bytesRead <= 64 * 1024, 'recent model discovery must not read the whole large transcript');
  const tailBytes = bytesRead;

  const metadata = path.join(root, 'metadata');
  fs.mkdirSync(metadata);
  for (let i = 0; i < 30; i++) {
    const file = path.join(metadata, `${i}.jsonl`);
    fs.writeFileSync(file, record('claude-sonnet'));
    fs.utimesSync(file, i + 1, i + 1);
  }
  assert.deepEqual((await newestClaudeTranscriptFiles(metadata, 20)).map(file => path.basename(file)), Array.from({ length: 20 }, (_, i) => `${29 - i}.jsonl`));

  // Drive the real catalog loader through a local CLI; no account/model calls.
  const cli = path.join(root, process.platform === 'win32' ? 'claude-fixture.cmd' : 'claude-fixture');
  const countFile = path.join(root, 'cli-count');
  const claudeControl = path.join(root, 'claude-control.json');
  const claudeInvocations = path.join(root, 'claude-invocations.jsonl');
  fs.writeFileSync(claudeControl, JSON.stringify({ mode: 'success', version: '2.1.306' }));
  fs.writeFileSync(cli, `#!${process.execPath}
const fs=require('node:fs');
const args=process.argv.slice(2);
fs.appendFileSync(${JSON.stringify(claudeInvocations)},JSON.stringify(args)+'\\n');
const control=JSON.parse(fs.readFileSync(${JSON.stringify(claudeControl)},'utf8'));
if(args.includes('/config')||args.includes('/fast on')) {
  // Real \`claude -p\` waits on piped input, so a probe that leaves stdin open must fail here.
  const stdin=require('node:tty').isatty(0)?'':fs.readFileSync(0,'utf8');
  if(stdin) process.exit(8);
}
if(args.includes('--version')) {
  if(control.mode==='version-error') process.exit(6);
  process.stdout.write((control.version||'2.1.306')+'\\n'); process.exit(0);
}
if(args.includes('/fast on')) {
  if(control.mode==='error') process.exit(7);
  if(control.mode==='malformed') { process.stdout.write('{bad-json'); process.exit(0); }
  if(control.mode==='unavailable') { process.stdout.write(JSON.stringify({is_error:true,num_turns:0,result:'Fast unavailable'})); process.exit(0); }
  if(control.mode==='wrong-turns') { process.stdout.write(JSON.stringify({is_error:false,num_turns:1,result:'Fast mode ON'})); process.exit(0); }
  if(control.mode==='wrong-result') { process.stdout.write(JSON.stringify({is_error:false,num_turns:0,result:'Standard mode'})); process.exit(0); }
  process.stdout.write(JSON.stringify({is_error:false,num_turns:0,total_cost_usd:0,result:'Fast mode ON'})); process.exit(0);
}
fs.appendFileSync(${JSON.stringify(countFile)},'probe\\n');
setTimeout(()=>process.stdout.write('model=sonnet|opus|fable|opus[1m]|opusplan|claude-opus-4-7|claude-opus-6\\n'),150);
`, { mode: 0o700 });
  if (process.platform === 'win32') {
    const fixtureSource = `${cli}.cjs`;
    fs.writeFileSync(fixtureSource, fs.readFileSync(cli, 'utf8').replace(/^#![^\n]*\n/, ''));
    fs.writeFileSync(cli, `@"${process.execPath}" "${fixtureSource}" %*\r\n`);
  }
  const codexCli = path.join(root, process.platform === 'win32' ? 'codex-fixture.cmd' : 'codex-fixture');
  const codexControl = path.join(root, 'codex-control.json');
  const codexInvocations = path.join(root, 'codex-invocations.jsonl');
  fs.writeFileSync(codexControl, JSON.stringify({ mode: 'success' }));
  fs.writeFileSync(codexCli, `#!${process.execPath}
const fs=require('node:fs');
const args=process.argv.slice(2);
fs.appendFileSync(${JSON.stringify(codexInvocations)},JSON.stringify(args)+'\\n');
const control=JSON.parse(fs.readFileSync(${JSON.stringify(codexControl)},'utf8'));
if(args[0]==='features') {
  if(control.mode==='feature-error') process.exit(8);
  process.stdout.write(control.mode==='feature-disabled' ? 'fast_mode stable false\\n' : 'fast_mode stable true\\n'); process.exit(0);
}
if(args[0]==='debug'&&args[1]==='models') {
  if(control.mode==='live-failure'&&!args.includes('--bundled')) process.exit(9);
  const fast=(id='provider-priority')=>({id,name:'Fast',description:'2x speed, increased usage'});
  let tiers=[fast()];
  if(control.mode==='ambiguous') tiers=[fast('one'),fast('two')];
  if(control.mode==='malformed-tier') tiers=[fast('../priority')];
  if(control.mode==='no-tier'||args.includes('--bundled')) tiers=[];
  if(control.mode==='wrong-name') tiers=[{...fast(),name:'Accelerated'}];
  const tierField=control.mode==='snake-tier'?{service_tiers:tiers}:{serviceTiers:tiers};
  process.stdout.write(JSON.stringify({models:[{
    slug:'gpt-native',display_name:'GPT Native',visibility:'list',context_window:272000,
    supported_reasoning_levels:[{effort:'medium'}],default_reasoning_level:'medium',...tierField,
  }]})); process.exit(0);
}
process.exit(10);
`, { mode: 0o700 });
  if (process.platform === 'win32') {
    const fixtureSource = `${codexCli}.cjs`;
    fs.writeFileSync(fixtureSource, fs.readFileSync(codexCli, 'utf8').replace(/^#![^\n]*\n/, ''));
    fs.writeFileSync(codexCli, `@"${process.execPath}" "${fixtureSource}" %*\r\n`);
  }
  process.env.CORTEX_PROJECT_DIR = root;
  fs.writeFileSync(path.join(projects, 'recent.jsonl'), record('claude-fable') + '\n');
  const paths = await import('../lib/paths');
  mock.module('../lib/paths', () => ({
    ...paths,
    PROJECTS_DIR: projects,
    findClaudeBin: () => cli,
    findCodexBin: () => codexCli,
  }));
  fs.readFileSync = ((file: any, ...args: any[]) => {
    if (String(file) === settingsFile) return JSON.stringify({ model: configuredModel });
    if (String(file) === accountFile) return JSON.stringify({
      ...accountState,
      ...(disabledModel ? {
        cachedGrowthBookFeatures: {
          ...accountState.cachedGrowthBookFeatures,
          'tengu-model-error-overrides': { [disabledModel]: 'disabled' },
        },
      } : {}),
    });
    return Reflect.apply(originalReadFileSync, fs, [file, ...args]);
  }) as typeof fs.readFileSync;
  const {
    getAgentModelCatalog,
    getSelectableAgentModelCatalog,
    getStrictAgentModelCatalog,
    invalidateAgentModelCatalog,
  } = await import('../lib/agent-models');
  let ticks = 0;
  const heartbeat = setInterval(() => { ticks++; }, 10);
  let catalogs;
  try { catalogs = await Promise.all(Array.from({ length: 6 }, () => getAgentModelCatalog('claude'))); }
  finally { clearInterval(heartbeat); }
  assert(ticks >= 3, 'model discovery must leave the event loop responsive');
  assert(catalogs.every(c => c.source === 'provider' && c.activeModel === 'sonnet'));
  assert.equal(projectScans, 0, 'valid configured model must skip transcript discovery entirely');
  assert.equal(originalReadFileSync(countFile, 'utf8').trim().split('\n').length, 1, 'concurrent catalog reads remain coalesced');

  configuredModel = 'not-in-catalog';
  invalidateAgentModelCatalog('claude');
  assert.equal((await getAgentModelCatalog('claude')).activeModel, 'fable', 'invalid configured model retains the recent-transcript fallback');
  assert(projectScans > 0);
  const recent = path.join(projects, 'recent.jsonl');
  const unknown = path.join(projects, 'unknown.jsonl');
  fs.writeFileSync(unknown, record('unknown-provider-model'));
  fs.utimesSync(recent, 1, 1);
  fs.utimesSync(unknown, 2, 2);
  configuredModel = 'sonnet';
  disabledModel = 'sonnet';
  invalidateAgentModelCatalog('claude');
  const disabled = await getAgentModelCatalog('claude');
  assert.equal(disabled.activeModel, 'fable', 'disabled configuration and unknown recent model retain the next supported family fallback');
  assert(!disabled.models.some(model => model.value === 'sonnet'));

  const invocations = (file: string): string[][] => fs.existsSync(file)
    ? originalReadFileSync(file, 'utf8').trim().split('\n').filter(Boolean).map((line) => JSON.parse(line))
    : [];

  // Fast probes augment only Cortex-chat catalog copies. Base and strict
  // catalogs remain byte-compatible consumers with no capability metadata.
  configuredModel = 'sonnet';
  disabledModel = null;
  accountState = {
    oauthAccount: { organizationType: 'claude_pro', hasExtraUsageEnabled: false },
    cachedGrowthBookFeatures: { 'tengu_usage_overage_included_models': ['Fable 5.2'] },
  };
  invalidateAgentModelCatalog('claude');
  const creditsOff = await getAgentModelCatalog('claude');
  assert.equal(creditsOff.models.find(model => model.value === 'fable')?.disabled, true,
    'a Pro account with Extra Usage off keeps Fable upgrade-gated');

  accountState = {
    oauthAccount: { organizationType: 'claude_pro', hasExtraUsageEnabled: true },
    cachedGrowthBookFeatures: { 'tengu_usage_overage_included_models': ['Fable', 'Fable 5.2'] },
  };
  invalidateAgentModelCatalog('claude');
  const creditsEntitled = await getAgentModelCatalog('claude');
  assert.equal(creditsEntitled.models.find(model => model.value === 'fable')?.disabled, undefined,
    'an Extra Usage entitlement makes the provider Fable alias selectable');
  assert.equal(creditsEntitled.models.find(model => model.value === 'fable[1m]')?.disabled, undefined,
    'the entitlement unlocks every provider alias in the Fable family');

  accountState = {};
  fs.writeFileSync(claudeControl, JSON.stringify({ mode: 'success', version: '2.1.306' }));
  invalidateAgentModelCatalog('claude');
  const claudeProbeStart = invocations(claudeInvocations).length;
  const claudeSelectableCopies = await Promise.all(Array.from({ length: 4 }, () => getSelectableAgentModelCatalog('claude')));
  for (const selectable of claudeSelectableCopies) {
    assert(selectable.models.find(model => model.value === 'opus')?.fastMode);
    assert(selectable.models.find(model => model.value === 'claude-opus-5-5')?.fastMode);
    assert(selectable.models.find(model => model.value === 'opus[1m]')?.fastMode);
    assert.equal(selectable.models.find(model => model.value === 'sonnet')?.fastMode, undefined);
    assert.equal(selectable.models.find(model => model.value === 'fable')?.fastMode, undefined);
    assert.equal(selectable.models.find(model => model.value === 'opusplan')?.fastMode, undefined);
    assert.equal(selectable.models.find(model => model.value === 'claude-opus-4-7')?.fastMode, undefined);
    assert.equal(selectable.models.find(model => model.value === 'claude-opus-6')?.fastMode, undefined);
  }
  const claudeProbeCalls = invocations(claudeInvocations).slice(claudeProbeStart);
  assert.equal(claudeProbeCalls.filter(args => args.includes('--version')).length, 1, 'Claude version probes must coalesce');
  assert.equal(claudeProbeCalls.filter(args => args.includes('/fast on')).length, 1, 'Claude Fast probes must coalesce');
  assert((await getAgentModelCatalog('claude')).models.every(model => model.fastMode === undefined),
    'base Claude catalog must stay Fast-free');
  assert((await getStrictAgentModelCatalog('claude')).models.every(model => model.fastMode === undefined),
    'strict Claude catalog must stay Fast-free');
  const cachedClaudeCount = invocations(claudeInvocations).length;
  await getSelectableAgentModelCatalog('claude');
  assert.equal(invocations(claudeInvocations).length, cachedClaudeCount, 'verified Claude probe must be cached');

  for (const control of [
    { mode: 'success', version: '2.1.204' },
    { mode: 'success', version: 'development' },
    { mode: 'version-error', version: '2.1.306' },
    { mode: 'malformed', version: '2.1.306' },
    { mode: 'unavailable', version: '2.1.306' },
    { mode: 'wrong-turns', version: '2.1.306' },
    { mode: 'wrong-result', version: '2.1.306' },
    { mode: 'error', version: '2.1.306' },
  ]) {
    fs.writeFileSync(claudeControl, JSON.stringify(control));
    invalidateAgentModelCatalog('claude');
    const catalog = await getSelectableAgentModelCatalog('claude');
    assert(catalog.models.every(model => model.fastMode === undefined), `Claude ${control.mode}/${control.version} must fail closed`);
  }

  const codexCases = [
    { mode: 'success', expectedTier: 'provider-priority' },
    { mode: 'snake-tier', expectedTier: 'provider-priority' },
    { mode: 'feature-disabled', expectedTier: undefined },
    { mode: 'feature-error', expectedTier: undefined },
    { mode: 'ambiguous', expectedTier: undefined },
    { mode: 'malformed-tier', expectedTier: undefined },
    { mode: 'no-tier', expectedTier: undefined },
    { mode: 'wrong-name', expectedTier: undefined },
    { mode: 'live-failure', expectedTier: undefined },
  ] as const;
  for (const testCase of codexCases) {
    fs.writeFileSync(codexControl, JSON.stringify({ mode: testCase.mode }));
    invalidateAgentModelCatalog('codex');
    const selectable = await getSelectableAgentModelCatalog('codex');
    const native = selectable.models.find(model => model.value === 'gpt-native');
    assert(native, `Codex ${testCase.mode} must retain model discovery`);
    assert.equal(native.fastMode?.serviceTier, testCase.expectedTier, `Codex ${testCase.mode} tier`);
    assert(selectable.models.filter(model => model.value.startsWith('chatgpt-web/')).every(model => model.fastMode === undefined));
    assert((await getAgentModelCatalog('codex')).models.every(model => model.fastMode === undefined),
      `base Codex catalog must stay Fast-free for ${testCase.mode}`);
    if (testCase.mode === 'live-failure') {
      await assert.rejects(getStrictAgentModelCatalog('codex'), /live account model catalog/);
    } else {
      assert((await getStrictAgentModelCatalog('codex')).models.every(model => model.fastMode === undefined),
        `strict Codex catalog must stay Fast-free for ${testCase.mode}`);
    }
  }
  fs.writeFileSync(codexControl, JSON.stringify({ mode: 'success' }));
  invalidateAgentModelCatalog('codex');
  const codexProbeStart = invocations(codexInvocations).length;
  await Promise.all(Array.from({ length: 5 }, () => getSelectableAgentModelCatalog('codex')));
  const codexProbeCalls = invocations(codexInvocations).slice(codexProbeStart);
  assert.equal(codexProbeCalls.filter(args => args[0] === 'features').length, 1, 'Codex feature probes must coalesce');
  assert.equal(codexProbeCalls.filter(args => args[0] === 'debug' && !args.includes('--bundled')).length, 1,
    'Codex selectable discovery shares one live catalog read between the base catalog and Fast capability');

  // Probes never start the user's MCP servers.
  const claudeCatalogCalls = invocations(claudeInvocations).filter(args => args.includes('/config') || args.includes('/fast on'));
  assert(claudeCatalogCalls.length && claudeCatalogCalls.every(args => args.includes('--strict-mcp-config')),
    'Claude catalog and Fast probes must skip MCP startup');

  // A live catalog past its cache age answers at once and refreshes behind the
  // read; once it is too old, or the last result was a failure, reads wait again.
  const realNow = Date.now;
  const waitForInvocations = async (file: string, count: number) => {
    for (let i = 0; i < 500 && invocations(file).length < count; i++) await new Promise(resolve => setTimeout(resolve, 10));
    assert(invocations(file).length >= count, 'a stale read must start one background refresh');
  };
  try {
    fs.writeFileSync(claudeControl, JSON.stringify({ mode: 'success', version: '2.1.306' }));
    invalidateAgentModelCatalog('claude');
    const fresh = await getSelectableAgentModelCatalog('claude');
    assert.equal(fresh.source, 'provider');
    const beforeStale = invocations(claudeInvocations).length;

    let offset = 6 * 60 * 1000;
    Date.now = () => realNow() + offset;
    const staleStartedAt = realNow();
    const staleReads = await Promise.all(Array.from({ length: 3 }, () => getSelectableAgentModelCatalog('claude')));
    assert(realNow() - staleStartedAt < 100, 'a stale live catalog must not wait for the provider CLI');
    assert(staleReads.every(read => read.source === 'provider' && read.models.find(model => model.value === 'opus')?.fastMode));
    await waitForInvocations(claudeInvocations, beforeStale + 3);
    await new Promise(resolve => setTimeout(resolve, 300)); // the fixture's /config answers after 150 ms
    const refreshCalls = invocations(claudeInvocations).slice(beforeStale);
    assert.equal(refreshCalls.filter(args => args.includes('/config')).length, 1, 'concurrent stale reads share one catalog refresh');
    assert.equal(refreshCalls.filter(args => args.includes('/fast on')).length, 1, 'concurrent stale reads share one Fast refresh');

    const strictStart = invocations(claudeInvocations).length;
    await getStrictAgentModelCatalog('claude', { force: true });
    assert.equal(invocations(claudeInvocations).length - strictStart, 1, 'a forced strict catalog stays a live read');

    offset += 2 * 60 * 60 * 1000;
    const expiredStart = invocations(claudeInvocations).length;
    await getAgentModelCatalog('claude');
    assert.equal(invocations(claudeInvocations).length - expiredStart, 1, 'a catalog past the stale limit must wait for a live read');
  } finally {
    Date.now = realNow;
  }

  console.log(JSON.stringify({
    passed: true,
    parityCases: cases.length,
    largeFileBytes: fs.statSync(large).size,
    tailBytes,
    configuredModelProjectScans: 0,
    coalescedCliCalls: 1,
    claudeFastCases: 9,
    codexFastCases: codexCases.length,
  }));
} finally {
  fsp.open = originalOpen;
  fsp.readdir = originalReaddir;
  fs.readFileSync = originalReadFileSync;
  fs.readdirSync = originalReaddirSync;
  if (originalProjectDir === undefined) delete process.env.CORTEX_PROJECT_DIR;
  else process.env.CORTEX_PROJECT_DIR = originalProjectDir;
  fs.rmSync(root, { recursive: true, force: true });
}
