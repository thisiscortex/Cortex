import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

if (process.platform !== 'win32') {
  console.log('Windows verifier aggregate: skipped (Windows-only host checks)');
  process.exit(0);
}

const bun = resolveBunExecutable();
const node = process.execPath;
const checks = [
  ['Electron development launcher', node, ['--test', 'scripts/electron-dev.test.js']],
  ['PowerShell Python qualification', 'powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', 'scripts/verify-python-qualification.ps1']],
  ['PowerShell setup syntax', 'powershell.exe', ['-NoProfile', '-Command', "[void][ScriptBlock]::Create((Get-Content -Raw -LiteralPath 'setup.ps1')); [void][ScriptBlock]::Create((Get-Content -Raw -LiteralPath 'install.ps1'))"]],
  ['Dependency lock parity', node, ['scripts/verify-dependency-locks.mjs']],
  ['System prompt routing', bun, ['scripts/verify-system-prompt-routing.ts']],
  ['Conversation project archive', bun, ['scripts/verify-conversation-project.ts']],
  ['Context compaction', bun, ['scripts/verify-context-compaction.ts']],
  ['Codex automations', bun, ['scripts/verify-codex-app-automations.ts']],
  ['Session turn gate', bun, ['scripts/verify-session-turn-gate.ts']],
  ['Conversation steering', bun, ['scripts/verify-conversation-steering.ts']],
  ['Realtime voice', bun, ['scripts/verify-realtime-voice.ts']],
  ['Realtime draft adoption', bun, ['scripts/verify-realtime-draft-adoption.ts']],
  ['Realtime continuity', bun, ['scripts/verify-realtime-continuity.ts']],
  ['Realtime chat UI', bun, ['scripts/verify-realtime-chat-ui.ts']],
  ['Voice executor', bun, ['scripts/verify-voice-executor.ts']],
  ['Realtime browser context', bun, ['scripts/verify-realtime-browser-context.ts']],
  // verify:realtime-relay requires an authenticated Codex live turn and stays
  // outside unattended CI by design.
  ['Cortex skill frontmatter', bun, ['scripts/verify-cortex-skills.ts']],
  ['App updater', bun, ['scripts/verify-app-update.ts']],
  ['Private Windows state', bun, ['scripts/verify-private-state.ts']],
  ['Node PTY lifecycle', node, ['scripts/verify-node-pty-smoke.mjs']],
  ['Computer-control lifecycle', node, ['--test', 'electron/computer-control-main.test.js']],
  ['Cortex Builder product channel', bun, ['scripts/verify-cortex-builder-product-channel.ts']],
  ['Cortex Builder release driver', bun, ['scripts/verify-cortex-builder-release-driver.ts']],
  ['AI Trader bundle', bun, ['scripts/verify-ai-trader-bundle.ts']],
  ['CUA installer and fail-closed target', bun, ['scripts/verify-cua-driver-installer.ts']],
  ['CUA service lifecycle', node, ['scripts/verify-cua-driver-service.mjs']],
  ['Comp AI CRM source', bun, ['scripts/verify-comp-crm.ts']],
  ['Comp AI CRM window fail-closed target', node, ['scripts/verify-comp-crm-window.mjs']],
  ['Cinematic filter cleanup', bun, ['scripts/verify-cinematic-filter.ts']],
  ['Macro HUD self-hosted smoke', node, ['scripts/verify-macro-hud-smoke.mjs']],
];

for (const [label, command, args] of checks) {
  console.log(`\n[windows] ${label}`);
  const result = spawnSync(command, args, {
    cwd: process.cwd(),
    env: process.env,
    stdio: 'inherit',
    windowsHide: true,
    timeout: 180_000,
  });
  if (result.error) throw new Error(`${label} could not run: ${result.error.message}`);
  if (result.status !== 0) process.exit(result.status ?? 1);
}

console.log(`\nWindows verifier aggregate passed (${checks.length} focused checks).`);

function resolveBunExecutable() {
  const candidates = [process.env.CORTEX_BUN_BIN];
  for (const entry of String(process.env.PATH || '').split(path.delimiter)) {
    if (!entry) continue;
    candidates.push(path.join(entry, 'bun.exe'));
    if (/node_modules[\\/]\.bin$/i.test(entry)) {
      candidates.push(path.resolve(entry, '..', 'bun', 'bin', 'bun.exe'));
    }
  }
  return candidates.find((candidate) => candidate && fs.existsSync(candidate)) || 'bun.exe';
}
