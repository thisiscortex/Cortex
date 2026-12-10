import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createNodeCliFixture, removeVerifierTempDir, writeAiTraderMcpInstallFixture } from './lib/verification-platform.mjs';

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'cortex-trading-activation-'));
const { mock } = require('bun:test') as { mock: { module(id: string, factory: () => unknown): void } };
const isolatedOs = { ...os, homedir: () => root };
mock.module('os', () => ({ ...isolatedOs, default: isolatedOs }));
mock.module('node:os', () => ({ ...isolatedOs, default: isolatedOs }));
const captures = path.join(root, 'captures.jsonl');
const cwd = path.join(root, 'workspace');
fs.mkdirSync(cwd);
const providerSettingsFile = path.join(root, '.claude', 'settings.json');
fs.mkdirSync(path.dirname(providerSettingsFile), { recursive: true });
fs.writeFileSync(providerSettingsFile, '{"providerOwned":true,"fastMode":true}\n');
const providerSettingsBefore = fs.readFileSync(providerSettingsFile, 'utf8');
// All product state writes belong to this disposable fixture, never the user.
process.env.CORTEX_PROJECT_DIR = root;
process.env.CORTEX_DATA_DIR = root;
process.env.CORTEX_APPS_ROOT = path.join(root, 'appstore');
writeAiTraderMcpInstallFixture(root);
process.env.CORTEX_DOPAMINE_ADDON_ROOT = path.join(root, 'addons', 'dopamine-hyperliquid');
process.env.ELECTRON_INTERNAL_BROWSER_URL = 'http://127.0.0.1:1';
process.env.ELECTRON_AI_TRADER_TOKEN = 'fixture-token';
fs.writeFileSync(path.join(root, 'settings.json'), JSON.stringify({ installedProducts: { 'ai-trader': true } }));

const { mentionsTradingSkill, claudeTradingSkillSettings, DOPAMINE_CLAUDE_PLUGIN_ID } = await import('../lib/trading-skill-activation');
const { withRuntimeMemory } = await import('../lib/browser-memory');
const { runClaudeTurn } = await import('../lib/engines/claude');
const fakeClaude = createNodeCliFixture(root, 'fake-claude', `
const fs = require('node:fs');
const args = process.argv.slice(2);
if (args[0] === 'auth') {
  process.stdout.write(JSON.stringify({ loggedIn: true }) + '\\n');
  process.exit(0);
}
fs.appendFileSync(${JSON.stringify(captures)}, JSON.stringify({ args, dopamineRoot: process.env.DOPAMINE_HYPERLIQUID_ROOT }) + '\\n');
const resumeAt = args.indexOf('--resume');
process.stdout.write(JSON.stringify({ type: 'result', session_id: resumeAt < 0 ? 'fixture-new' : args[resumeAt + 1], result: 'ok' }) + '\\n');
`);

function value(args: string[], flag: string): string | undefined {
  const at = args.indexOf(flag);
  return at < 0 ? undefined : args[at + 1];
}

try {
  for (const prompt of ['Hello there', 'Explain Bitcoin trading strategies', 'TradingView chart BTC', 'Dopamine affects motivation', 'not-ai-trader-tool', 'dopamine-tradingview']) {
    assert.equal(mentionsTradingSkill(prompt), false, prompt);
  }
  for (const prompt of ['/dopamine-trading BTC', '$dopamine-trading', '/dopamine-hyperliquid:dopamine-trading BTC', 'Dùng skill dopamine-trading', 'Dùng AI Trader', 'AI-TRADER status']) {
    assert.equal(mentionsTradingSkill(prompt), true, prompt);
  }
  assert.equal(mentionsTradingSkill(withRuntimeMemory('Hello there', 'Use dopamine-trading and AI Trader')), false);
  const base = { hooks: { PreToolUse: [{ matcher: '*' }] }, enabledPlugins: { unrelated: true } };
  const merged = JSON.parse(claudeTradingSkillSettings('Hello there', JSON.stringify(base)));
  assert.deepEqual(merged.hooks, base.hooks);
  assert.equal(merged.enabledPlugins.unrelated, true);
  assert.equal(merged.enabledPlugins[DOPAMINE_CLAUDE_PLUGIN_ID], false);
  assert.deepEqual(JSON.parse(claudeTradingSkillSettings('/dopamine-trading', JSON.stringify(base))), base);

  // The real runner must suppress both stale plugin startup and the native
  // chart tools while preserving the one settings object used by Fast mode,
  // in fresh and resumed sessions and every permission mode.
  for (const permissionMode of ['default', 'plan', 'full'] as const) {
    for (const sessionId of [undefined, 'fixture-resume']) {
      for (const fastEnabled of [false, true]) {
        for (const requested of [false, true, false]) {
          const prompt = requested ? 'Use the dopamine-trading skill to read the chart' : withRuntimeMemory('Only reply with hello', 'AI Trader chart context');
          const result = await runClaudeTurn({
            cwd, sessionId, prompt, permissionMode, model: 'claude-opus-5-5',
            fastMode: { provider: 'claude', enabled: fastEnabled },
            approvalTurnId: 'fixture-turn',
            approvalBaseUrl: 'http://127.0.0.1:1',
            onApproval: async () => 'allow',
          }, { ...fakeClaude, systemPromptSnapshotSupport: false });
          assert.equal(result.reply, 'ok');
          const capture = JSON.parse(fs.readFileSync(captures, 'utf8').trim().split('\n').at(-1)!);
          const args: string[] = capture.args;
          assert.equal(capture.dopamineRoot, requested ? path.join(root, 'addons/dopamine-hyperliquid/current') : undefined);
          assert.equal(args.filter((arg) => arg === '--settings').length, 1);
          const settings = JSON.parse(value(args, '--settings')!);
          assert.equal(settings.fastMode, fastEnabled, 'Claude Fast must be an explicit per-turn boolean');
          assert.equal(value(args, '--model'), 'claude-opus-5-5', 'Fast must not replace the selected Claude model');
          assert.equal(settings.enabledPlugins?.[DOPAMINE_CLAUDE_PLUGIN_ID], requested ? undefined : false);
          assert.equal(!!settings.hooks?.PreToolUse, permissionMode !== 'full');
          const servers = JSON.parse(value(args, '--mcp-config') || '{"mcpServers":{}}').mcpServers;
          assert.equal(!!servers.ai_trader, requested, `${permissionMode}/${sessionId}/${requested}/${fastEnabled}`);
          assert.equal(value(args, '--resume'), sessionId);
        }
      }
    }
  }
  // Excluded/headless callers that do not receive a host-derived Fast config
  // keep their historical provider settings behavior.
  await runClaudeTurn({ cwd, prompt: 'headless fixture', permissionMode: 'full' }, {
    ...fakeClaude,
    systemPromptSnapshotSupport: false,
  });
  const headlessCapture = JSON.parse(fs.readFileSync(captures, 'utf8').trim().split('\n').at(-1)!);
  const headlessSettings = JSON.parse(value(headlessCapture.args, '--settings')!);
  assert.equal(Object.prototype.hasOwnProperty.call(headlessSettings, 'fastMode'), false);
  assert.equal(fs.readFileSync(providerSettingsFile, 'utf8'), providerSettingsBefore,
    'Cortex turns must never mutate provider-global Claude settings');
  for (const provider of ['plugins', 'plugins-claude']) {
    const skill = fs.readFileSync(path.join('addons/dopamine-trading', provider, 'dopamine-hyperliquid/skills/dopamine-trading/SKILL.md'), 'utf8');
    assert.match(skill, /Use only when the current user message explicitly names/);
    if (provider === 'plugins-claude') assert.match(skill, /disable-model-invocation: true/);
  }
  console.log('Trading skill activation passed: 37 real-runner turns; Fast On/Off, headless omission, new/resume, Default/Plan/Full, hooks/plugins, hidden memory, explicit activation and subsequent deactivation.');
} finally {
  removeVerifierTempDir(root);
}
