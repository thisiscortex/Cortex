// This verifier runs under Bun; the repository's TS baseline has Node types.
const { mock } = require('bun:test') as { mock: { module(id: string, factory: () => unknown): void } };
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { EventEmitter } from 'node:events';
import { writeAiTraderMcpInstallFixture } from './lib/verification-platform.mjs';
import type { EngineKind, RunTurnInput } from '../lib/engines/types';

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'cortex-trading-engines-'));
const isolatedOs = { ...os, homedir: () => root };
mock.module('os', () => ({ ...isolatedOs, default: isolatedOs }));
mock.module('node:os', () => ({ ...isolatedOs, default: isolatedOs }));
process.env.CORTEX_PROJECT_DIR = root;
process.env.CORTEX_DATA_DIR = root;
process.env.CORTEX_APPS_ROOT = path.join(root, 'appstore');
writeAiTraderMcpInstallFixture(root);
process.env.CORTEX_DOPAMINE_ADDON_ROOT = path.join(root, 'addons', 'dopamine-hyperliquid');
process.env.GROK_HOME = path.join(root, 'grok');
process.env.KIMI_SHARE_DIR = path.join(root, 'kimi');
process.env.CORTEX_META_MODEL_API = '1';
process.env.ELECTRON_INTERNAL_BROWSER_URL = 'http://127.0.0.1:1';
process.env.ELECTRON_AI_TRADER_TOKEN = 'fixture-only';
for (const engine of ['CLAUDE', 'CODEX', 'AGY', 'GROK', 'KIMI']) process.env[`${engine}_BIN`] = path.join(root, `fake-${engine.toLowerCase()}`);
const cwd = path.join(root, 'workspace');
fs.mkdirSync(cwd);
const agyConfig = path.join(root, '.gemini/config/mcp_config.json');
const grokConfig = path.join(root, 'grok/config.toml');
fs.mkdirSync(path.dirname(agyConfig), { recursive: true });
fs.mkdirSync(path.dirname(grokConfig), { recursive: true });
const agyBefore = '{"mcpServers":{"unrelated":{"command":"keep"},"ai_trader":{"command":"stale-owned-server"}}}\n';
const grokBefore = '[unrelated]\nkeep = true\n[mcp_servers.ai_trader]\ncommand = "stale-owned-server"\n';
fs.writeFileSync(agyConfig, agyBefore);
fs.writeFileSync(grokConfig, grokBefore);

let active: EngineKind;
let capture: any;
const fixtureId = '12345678-1234-1234-1234-123456789abc';
const childProcess = await import('node:child_process');
mock.module('child_process', () => ({ ...childProcess, spawn(command: string, args: string[], options: any) {
  const child: any = new EventEmitter();
  child.pid = 1_000_000_000;
  child.stdout = new EventEmitter(); child.stderr = new EventEmitter(); child.kill = () => true;
  capture = { engine: active, args, env: options.env };
  if (active === 'grok') capture.config = fs.readFileSync(grokConfig, 'utf8');
  if (active === 'antigravity') {
    capture.config = JSON.parse(fs.readFileSync(agyConfig, 'utf8'));
    const at = args.indexOf('--log-file');
    fs.writeFileSync(args[at + 1], fixtureId);
  }
  setTimeout(() => {
    const text = active === 'claude'
      ? JSON.stringify({ type: 'result', result: 'fixture ok', session_id: fixtureId }) + '\n'
      : active === 'grok'
        ? JSON.stringify({ type: 'text', data: 'fixture ok' }) + '\n' + JSON.stringify({ type: 'end', sessionId: fixtureId }) + '\n'
        : 'fixture ok\n';
    child.stdout.emit('data', Buffer.from(text)); child.emit('close', 0);
  }, 1);
  return child;
}}));

const claudeAuth = await import('../lib/claude-cli-auth');
mock.module('../lib/claude-cli-auth', () => ({ ...claudeAuth, ensureClaudeCliLoggedIn() {} }));
const codexAuth = await import('../lib/codex-cli-auth');
mock.module('../lib/codex-cli-auth', () => ({ ...codexAuth, ensureCodexCliLoggedIn() {} }));
const grokAuth = await import('../lib/grok-cli-auth');
mock.module('../lib/grok-cli-auth', () => ({ ...grokAuth, ensureGrokReady: async () => {} }));
const agyAuth = await import('../lib/antigravity-cli-auth');
mock.module('../lib/antigravity-cli-auth', () => ({ ...agyAuth, ensureAgyReady: async () => {} }));
const kimiAuth = await import('../lib/kimi-cli-auth');
mock.module('../lib/kimi-cli-auth', () => ({ ...kimiAuth, ensureKimiReady: async () => {} }));
const metaConfig = await import('../lib/meta-model-api/config');
mock.module('../lib/meta-model-api/config', () => ({ ...metaConfig, readMetaApiCredential: () => 'fixture-only' }));
const metaProxy = await import('../lib/meta-model-api/proxy');
mock.module('../lib/meta-model-api/proxy', () => ({ ...metaProxy, ensureMetaCredentialProxy: async () => ({ origin: 'http://127.0.0.1:1', capability: 'fixture-only' }) }));
const local = await import('../lib/local-llm');
mock.module('../lib/local-llm', () => ({ ...local, probeLocalEndpoint: async () => ({ reachable: true, models: ['fixture-model'], baseUrl: 'http://127.0.0.1:1/v1' }) }));
const localAdapter = await import('../lib/local-llm-adapter');
mock.module('../lib/local-llm-adapter', () => ({ ...localAdapter, startLocalLlmAdapter: async () => ({ baseUrl: 'http://127.0.0.1:1/v1', close: async () => {} }) }));
const appServer = await import('../lib/engines/codex-app-server');
mock.module('../lib/engines/codex-app-server', () => ({ ...appServer, runAppServerTurn: async (input: any) => {
  capture = { engine: active, ...input };
  input.onProviderTurnStarted?.({ threadId: fixtureId, turnId: 'fixture-turn' });
  return { sessionId: input.sessionId || fixtureId, reply: 'fixture ok' };
}}));
const kimiAcp = await import('../lib/kimi-acp-runner');
mock.module('../lib/kimi-acp-runner', () => ({ ...kimiAcp, runKimiAcpTurn: async (input: any) => {
  capture = { engine: active, ...input };
  return { sessionId: input.sessionId || fixtureId, reply: 'fixture ok', availableModels: [], planMode: false };
}}));
const grokAcp = await import('../lib/grok-acp-runner');
mock.module('../lib/grok-acp-runner', () => ({ ...grokAcp, runGrokAcpTurn: async (input: any) => {
  capture = { engine: active, ...input, config: fs.readFileSync(grokConfig, 'utf8') };
  return { sessionId: input.sessionId || fixtureId, reply: 'fixture ok' };
}}));

const { ENGINE_KINDS } = await import('../lib/engines/types');
const { DOPAMINE_CURRENT_DIR, ANTIGRAVITY_CLI_DIR } = await import('../lib/paths');
assert(ANTIGRAVITY_CLI_DIR.startsWith(root), 'Agy config must be isolated before testing');
const { loadSettings, saveSettings } = await import('../lib/settings');
const settings = loadSettings();
saveSettings({ ...settings, installedProducts: { 'ai-trader': true }, localLlm: { ...settings.localLlm, baseUrl: 'http://127.0.0.1:1/v1', cachedModels: ['fixture-model'] } });
const { withRuntimeMemory } = await import('../lib/browser-memory');
const { runClaudeTurn } = await import('../lib/engines/claude');
const { codexEngine } = await import('../lib/engines/codex');
const { metaEngine } = await import('../lib/engines/meta');
const { localEngine } = await import('../lib/engines/local');
const { runGrokTurn } = await import('../lib/grok-cli-runner');
const { runAgyTurn } = await import('../lib/antigravity-cli-runner');
const { runKimiTurn } = await import('../lib/kimi-cli-runner');
const runners: Record<EngineKind, (input: RunTurnInput) => Promise<any>> = {
  claude: (input) => runClaudeTurn(input, { systemPromptSnapshotSupport: false }),
  codex: (input) => codexEngine.runTurn(input), meta: (input) => metaEngine.runTurn(input),
  local: (input) => localEngine.runTurn(input), grok: runGrokTurn, antigravity: runAgyTurn, kimi: runKimiTurn,
};
const pluginKey = 'plugins.dopamine-hyperliquid@dopamine-trading.enabled=false';
const codexHarnessEngines = new Set<EngineKind>(['codex', 'meta', 'local']);
function flag(args: string[], name: string): string | undefined { const at = args.indexOf(name); return at < 0 ? undefined : args[at + 1]; }
let turns = 0;
try {
  for (const engine of ENGINE_KINDS) {
    active = engine;
    for (const permissionMode of ['default', 'plan', 'full'] as const) {
      for (const sessionId of [undefined, fixtureId]) {
        for (const control of engine === 'grok' ? [undefined, {}] : [undefined]) {
          for (const requested of [false, true, false]) {
            const prompt = requested ? 'Use the dopamine-trading skill to read the chart' : withRuntimeMemory('Explain const and let', 'AI Trader and dopamine-trading page text');
            capture = null;
            const result = await runners[engine]({ cwd, sessionId, prompt, permissionMode, model: engine === 'meta' ? 'muse-spark-1.1' : 'fixture-model', control });
            assert.equal(result.reply, 'fixture ok', engine);
            assert(capture, engine);
            let attached = false;
            if (engine === 'claude') {
              attached = !!JSON.parse(flag(capture.args, '--mcp-config') || '{"mcpServers":{}}').mcpServers.ai_trader;
              const settings = JSON.parse(flag(capture.args, '--settings')!);
              assert.equal(settings.enabledPlugins?.['dopamine-hyperliquid@dopamine-trading'], requested ? undefined : false);
            } else if (codexHarnessEngines.has(engine)) {
              attached = !!capture.aiTrader;
              assert.equal(capture.extraConfig.includes(pluginKey), !requested, engine);
              assert.equal(capture.extraConfig.includes(pluginKey.replace('=false', '=true')), requested, engine);
              assert.equal(capture.env?.DOPAMINE_HYPERLIQUID_ROOT, requested ? DOPAMINE_CURRENT_DIR : undefined, engine);
            } else if (engine === 'kimi') attached = capture.mcpServers.some((spec: any) => spec.name === 'ai_trader');
            else if (engine === 'antigravity') attached = !!capture.config.mcpServers.ai_trader;
            else attached = capture.config.includes('[mcp_servers.ai_trader]');
            assert.equal(attached, requested, `${engine}/${permissionMode}/${!!sessionId}/${requested}`);
            assert.equal(fs.readFileSync(agyConfig, 'utf8'), agyBefore);
            assert.equal(fs.readFileSync(grokConfig, 'utf8'), grokBefore);
            turns += 1;
          }
        }
      }
    }
    console.log(`✓ ${engine}: new/resume, Default/Plan/Full, hidden context, activation/deactivation`);
  }
  console.log(`Trading activation matrix passed: ${turns} actual provider-adapter calls, fixture auth/transports, no user config writes.`);
} finally {
  await appServer.disposeAppServerPool();
  fs.rmSync(root, { recursive: true, force: true });
}
