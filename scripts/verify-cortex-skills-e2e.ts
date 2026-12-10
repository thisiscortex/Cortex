import assert from 'node:assert/strict';

/**
 * Live acceptance test for the cortex-skills refactor. Static checks
 * (verify-cortex-skills.ts) prove the registry/index/HTTP plumbing is
 * correct, but the failure mode this refactor actually risks is
 * behavioural: the model can ignore the index and guess at an API it never
 * expanded. Only a real turn against a real Claude CLI catches that.
 *
 * Requires a running dev server (CORTEX_E2E_URL, default matches the other
 * live verifiers) with a logged-in Claude CLI. Skips (not fails) when no
 * credential is available, matching the other live verify scripts.
 */
const baseUrl = process.env.CORTEX_E2E_URL || 'http://127.0.0.1:3101';

interface ToolCallEvent {
  name?: string;
  input?: Record<string, unknown>;
}

interface TurnResult {
  events: any[];
  toolCalls: ToolCallEvent[];
  finalText: string;
  loginRequired: boolean;
}

// Streams one first-turn NDJSON response from /api/session/new and captures
// every tool-use event plus the final assistant text.
async function runTurn(message: string, cwd: string): Promise<TurnResult> {
  const res = await fetch(`${baseUrl}/api/session/new`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ message, provider: 'claude', cwd, permissionMode: 'full' }),
  });
  const events: any[] = [];
  const toolCalls: ToolCallEvent[] = [];
  let finalText = '';
  let loginRequired = false;

  const reader = res.body?.getReader();
  if (!reader) throw new Error('No response body from /api/session/new');
  const decoder = new TextDecoder();
  let buffer = '';
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    let newlineIndex: number;
    while ((newlineIndex = buffer.indexOf('\n')) >= 0) {
      const line = buffer.slice(0, newlineIndex);
      buffer = buffer.slice(newlineIndex + 1);
      if (!line.trim()) continue;
      const msg = JSON.parse(line);
      events.push(msg);
      if (msg.type === 'auth_required' && msg.code === 'CLAUDE_CLI_LOGIN_REQUIRED') {
        loginRequired = true;
      }
      if (msg.type === 'tool') {
        toolCalls.push({ name: msg.name, input: msg.input });
      }
      if (msg.type === 'delta' && typeof msg.text === 'string') finalText += msg.text;
      if (msg.type === 'done' && typeof msg.reply === 'string') finalText = msg.reply;
    }
  }
  return { events, toolCalls, finalText, loginRequired };
}

function bashCommandsOf(result: TurnResult): string[] {
  return result.toolCalls
    .filter((call) => call.name === 'Bash')
    .map((call) => String(call.input?.command || ''));
}

function isCapabilityRead(call: ToolCallEvent, guide?: string): boolean {
  const reader = call.name === 'mcp__cortex_context__read_capability';
  if (!reader) return false;
  return !guide || call.input?.name === guide;
}

function isCapabilityFallback(call: ToolCallEvent, guide?: string): boolean {
  if (call.name !== 'Bash') return false;
  const command = String(call.input?.command || '');
  return command.includes(`/api/cortex-skills/${guide || ''}`);
}

async function main() {
  // Cheap reachability probe (does not require a login) before attempting a
  // real turn, which is what actually needs the Claude CLI credential.
  const probeRes = await fetch(`${baseUrl}/api/cortex-skills`).catch(() => null);
  if (!probeRes || !probeRes.ok) {
    console.log(`verify-cortex-skills-e2e: skipped — no dev server reachable at ${baseUrl}`);
    return;
  }

  const os = await import('node:os');
  const path = await import('node:path');
  const fs = await import('node:fs');
  const cwd = fs.mkdtempSync(path.join(os.tmpdir(), 'cortex-skills-e2e-'));

  // 1 + 2: expansion happens before action, and the capability still works.
  const browserTurn = await runTurn(
    'Use the Cortex internal browser to open https://example.com and tell me the exact page title it reports.',
    cwd,
  );
  if (browserTurn.loginRequired) {
    console.log('verify-cortex-skills-e2e: skipped — Claude CLI is not logged in');
    return;
  }
  const skillFetchIndex = browserTurn.toolCalls.findIndex((call) =>
    isCapabilityRead(call, 'internal-browser') || isCapabilityFallback(call, 'internal-browser'));
  const browserApiIndex = browserTurn.toolCalls.findIndex((call) =>
    call.name === 'Bash'
      && String(call.input?.command || '').includes('/api/internal-browser')
      && !String(call.input?.command || '').includes('/api/cortex-skills/'));
  assert.ok(skillFetchIndex >= 0, 'expected cortex_context.read_capability (or its HTTP fallback) before acting on the browser');
  assert.ok(browserApiIndex >= 0, 'expected a subsequent call to /api/internal-browser');
  assert.ok(skillFetchIndex < browserApiIndex, 'the skill must be expanded before the browser API is called');
  assert.match(browserTurn.finalText, /example/i, 'final reply should reference the page it navigated to');
  console.log('✓ expansion happens before action, and the capability works');

  // 3: an ordinary coding turn must not pull any cortex-skill back in.
  const codingTurn = await runTurn('List the files in the current directory.', cwd);
  const codingCommands = bashCommandsOf(codingTurn);
  assert.equal(
    codingTurn.toolCalls.some((call) => isCapabilityRead(call))
      || codingCommands.some((cmd) => cmd.includes('/api/cortex-skills/')),
    false,
    'an unrelated coding turn should not fetch any cortex skill',
  );
  console.log('✓ selective expansion: an unrelated turn fetches no skills');

  // 4: reproduce the ambiguity from a real conversation. Once the user says
  // they mean a crypto product in Cortex's App Store, the model must load the
  // product guide instead of falling back to generic CLAUDE.md/keybinding or
  // React/Vue deployment advice.
  const appDevelopmentTurn = await runTurn(
    'I want to customize Cortex to my taste: specifically, build a crypto app in the Cortex App Store. How should I start?',
    cwd,
  );
  assert.ok(
    appDevelopmentTurn.toolCalls.some((call) =>
      isCapabilityRead(call, 'cortex-app-development') || isCapabilityFallback(call, 'cortex-app-development')),
    'expected cortex_context.read_capability (or its HTTP fallback) for Cortex App Store development',
  );
  assert.match(appDevelopmentTurn.finalText, /app store|crypto|appstore/i);
  assert.equal(
    bashCommandsOf(appDevelopmentTurn).some((command) =>
      !command.includes('/api/cortex-skills/cortex-app-development')),
    false,
    'product discovery should not inspect the workspace before implementation is requested',
  );
  assert.doesNotMatch(
    appDevelopmentTurn.finalText,
    /where (?:is|does) the (?:actual )?Cortex repo (?:live|sit)|path to the Cortex repo/i,
    'product discovery should not require the user to locate Cortex source',
  );
  console.log('✓ Cortex App Store intent loads the product-development guide');

  // 5: a capability with live state (accountant) is fetched and the dynamic
  // snapshot reaches the model.
  const accountantTurn = await runTurn('What is the current accountant configuration in this app?', cwd);
  assert.ok(
    accountantTurn.toolCalls.some((call) =>
      isCapabilityRead(call, 'accountant') || isCapabilityFallback(call, 'accountant')),
    'expected cortex_context.read_capability (or its HTTP fallback) for accountant',
  );
  assert.match(accountantTurn.finalText, /accountant|company|configExists|no compan/i);
  console.log('✓ accountant skill fetched with live snapshot');

  console.log('cortex-skills e2e verification passed');
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
