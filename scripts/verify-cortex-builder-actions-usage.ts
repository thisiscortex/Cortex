// Verifier for GitHub Actions minutes shown before the opt-in Windows build
// (lib/builder/actions-usage.ts): legacy and enhanced-billing usage shapes,
// Windows/macOS weighting, plan allowances, public repositories, a token that
// cannot read billing, and the advisory safety-check row.
//
// Hermetic: GitHub's API is a fetch stub and Builder state lives in a temp dir.

import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const stateDir = fs.mkdtempSync(path.join(os.tmpdir(), 'cortex-builder-usage-state-'));
process.env.CORTEX_BUILDER_STATE_DIR = stateDir;
process.env.CORTEX_PROJECT_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'cortex-builder-usage-project-'));
const TOKEN = 'ghp_stubtoken0123456789abcdefghijklmnop';
const REPO = 'octocat/cortex-ai-source';
const API = 'https://api.github.com';

const scenario = {
  private: true,
  ownerType: 'User' as 'User' | 'Organization',
  legacy: null as null | Record<string, unknown>,
  summary: null as null | Record<string, unknown>,
  plan: 'pro' as string | null,
  runMs: null as number | null,
};
const calls: string[] = [];
const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
globalThis.fetch = (async (input: RequestInfo | URL) => {
  const url = String(input);
  calls.push(url);
  if (url === `${API}/repos/${REPO}`) return json(200, { private: scenario.private, owner: { login: 'octocat', type: scenario.ownerType } });
  if (url === `${API}/repos/${REPO}/actions/runs/77/timing`) return scenario.runMs ? json(200, { run_duration_ms: scenario.runMs }) : json(404, { message: 'Not Found' });
  if (url === `${API}/users/octocat/settings/billing/actions` || url === `${API}/orgs/octocat/settings/billing/actions`) {
    return scenario.legacy ? json(200, scenario.legacy) : json(404, { message: 'Not Found' });
  }
  if (url.startsWith(`${API}/users/octocat/settings/billing/usage/summary?`) || url.startsWith(`${API}/organizations/octocat/settings/billing/usage/summary?`)) {
    assert.match(url, /product=actions/);
    return scenario.summary ? json(200, scenario.summary) : json(404, { message: 'Not Found' });
  }
  if (url.startsWith(`${API}/users/octocat/settings/billing/usage?`) || url.startsWith(`${API}/organizations/octocat/settings/billing/usage?`)) {
    return json(404, { message: 'Not Found' });
  }
  if (url === `${API}/user`) return json(200, { login: 'octocat', plan: scenario.plan ? { name: scenario.plan } : undefined });
  if (url === `${API}/orgs/octocat`) return json(200, { login: 'octocat', plan: scenario.plan ? { name: scenario.plan } : undefined });
  return json(500, { message: `unstubbed ${url}` });
}) as typeof fetch;

try {
  const usage = await import('../lib/builder/actions-usage');
  const store = await import('../lib/builder/store');
  const auth = await import('../lib/builder/auth');

  // ── Pure parsing ────────────────────────────────────────────────────
  assert.deepEqual(usage.usageFromLegacy({ total_minutes_used: 640, total_paid_minutes_used: 0, included_minutes: 2000 }), { used: 640, paid: 0, included: 2000 });
  assert.equal(usage.usageFromLegacy({ minutes_used_breakdown: { UBUNTU: 10, WINDOWS: 20, MACOS: 1 } }).used, 10 + 40 + 10, 'breakdown is weighted when no total');
  assert.deepEqual(
    usage.usageFromItems([
      { product: 'actions', sku: 'actions_linux', unitType: 'Minutes', grossQuantity: 100, netQuantity: 0 },
      { product: 'actions', sku: 'actions_windows', unitType: 'Minutes', grossQuantity: 50, netQuantity: 5 },
      { product: 'actions', sku: 'actions_storage', unitType: 'GigabyteHours', grossQuantity: 999 },
      { product: 'packages', sku: 'packages_storage', unitType: 'Minutes', grossQuantity: 999 },
    ]),
    { used: 200, paid: 10 },
    'Windows minutes count twice; storage and other products are ignored',
  );
  assert.deepEqual(usage.windowsBuildEstimate(19 * 60_000 - 1, true), { minutes: 38, measured: true });
  assert.deepEqual(usage.windowsBuildEstimate(null, true), { minutes: usage.DEFAULT_WINDOWS_BUILD_MINUTES, measured: false });
  assert.equal(usage.windowsBuildEstimate(60_000, false).minutes, 0, 'public repositories cost nothing');
  assert.equal(usage.includedMinutesForPlan('Pro'), 3000);
  assert.equal(usage.includedMinutesForPlan('mystery'), null);

  // ── Live reads through the stub ─────────────────────────────────────
  auth.saveAuth({ kind: 'pat', accessToken: TOKEN, user: { login: 'octocat', name: 'Octo', avatarUrl: null }, scopes: ['repo', 'workflow'] } as Parameters<typeof auth.saveAuth>[0]);
  const record = store.activeTargetRecord();
  record.selectedRepo = { id: 1, fullName: REPO, private: true, defaultBranch: 'main', cloneUrl: `https://github.com/${REPO}.git` };
  record.lastJob = { windows: { runId: 77, sourceRepo: REPO } } as unknown as typeof record.lastJob;

  // Public repository: free, and no billing endpoint is asked.
  scenario.private = false;
  let read = await usage.actionsUsage({ refresh: true });
  assert.equal(read.state, 'free');
  assert.equal(calls.some((url) => /billing/.test(url)), false);
  assert.equal(usage.actionsUsageCheck(read).ok, true);

  // Token without billing access: no-access with the PAT hint, never an error.
  scenario.private = true;
  read = await usage.actionsUsage({ refresh: true });
  assert.equal(read.state, 'no-access');
  assert.match(read.grantHint || '', /`user` scope/);
  assert.equal(usage.actionsUsageCheck(read).ok, true, 'unknown usage does not block');
  assert.equal(read.windowsBuildMinutes, usage.DEFAULT_WINDOWS_BUILD_MINUTES);

  scenario.ownerType = 'User';

  // Legacy endpoint: allowance comes with the answer; the last run sets the estimate.
  scenario.legacy = { total_minutes_used: 1960, total_paid_minutes_used: 0, included_minutes: 2000 };
  scenario.runMs = 15 * 60_000;
  auth.saveAuth({ kind: 'pat', accessToken: TOKEN, user: { login: 'octocat', name: 'Octo', avatarUrl: null }, scopes: ['repo', 'workflow', 'user'] } as Parameters<typeof auth.saveAuth>[0]);
  read = await usage.actionsUsage({ refresh: true });
  assert.equal(read.state, 'ok');
  assert.equal(read.remainingMinutes, 40);
  assert.equal(read.windowsBuildMinutes, 30);
  assert.equal(read.windowsBuildMeasured, true);
  assert.equal(usage.actionsUsageCheck(read).ok, true);
  scenario.legacy.total_minutes_used = 1990;
  read = await usage.actionsUsage();
  assert.equal(read.remainingMinutes, 40, 'cached for five minutes');
  read = await usage.actionsUsage({ refresh: true });
  assert.equal(read.remainingMinutes, 10);
  const low = usage.actionsUsageCheck(read);
  assert.equal(low.ok, false);
  assert.match(low.detail, /Only 10 minutes left/);

  // Enhanced billing: raw SKU minutes, allowance from the plan.
  scenario.legacy = null;
  scenario.summary = { usageItems: [
    { product: 'actions', sku: 'actions_linux', unitType: 'Minutes', grossQuantity: 300, netQuantity: 0 },
    { product: 'actions', sku: 'actions_windows', unitType: 'Minutes', grossQuantity: 100, netQuantity: 0 },
  ] };
  read = await usage.actionsUsage({ refresh: true });
  assert.equal(read.state, 'ok');
  assert.equal(read.usedMinutes, 500);
  assert.equal(read.includedMinutes, 3000);
  assert.equal(read.remainingMinutes, 2500);

  // Unknown plan: used minutes only, nothing claimed about what is left.
  scenario.plan = null;
  read = await usage.actionsUsage({ refresh: true });
  assert.equal(read.includedMinutes, null);
  assert.equal(read.remainingMinutes, null);
  assert.match(read.detail, /500 minutes used/);
  assert.equal(usage.actionsUsageCheck(read).ok, true);

  // Organization owner without access: the organization hint.
  scenario.ownerType = 'Organization';
  scenario.summary = null;
  read = await usage.actionsUsage({ refresh: true });
  assert.equal(read.state, 'no-access');
  assert.match(read.grantHint || '', /admin:org/);
  assert.equal(calls.some((url) => url.includes('/organizations/octocat/settings/billing/usage/summary')), true);

  console.log('Cortex Builder GitHub Actions usage verification passed.');
} finally {
  fs.rmSync(stateDir, { recursive: true, force: true });
}
