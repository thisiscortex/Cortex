/*
 * The road from "which OpenBot do you want" to a screen you can act on.
 *
 * This exists because every bug on that road was invisible to every other
 * check in the repo. Types passed, the suite passed, the components rendered —
 * and a person who chose Copilot OpenBot landed on Cortex's dashboard, or on a
 * settings page, or on nothing at all. Three times, three different causes:
 *
 *   1. the choice was saved and nothing led anywhere;
 *   2. the choice led to the settings page, which is where you change a
 *      decision rather than finish one;
 *   3. the branch keyed off "are the keys saved" instead of "is it running",
 *      so signing in bounced you back to the other product's dashboard;
 *   4. and the branch latched its answer before the config had loaded, so it
 *      never fired at all.
 *
 * Every one of those is a rendering decision made from live state. Only
 * driving the real page catches them, which is what this does.
 *
 * State is a throwaway CORTEX_OPENBOT_DIR (scripts/verify-browser-e2e.mjs
 * supplies it), so this never reads or writes the developer's own install.
 */
import assert from 'node:assert/strict';
import { chromium } from 'playwright-core';
import { findBrowserExecutable } from './lib/verification-platform.mjs';

const baseUrl = process.env.CORTEX_E2E_URL || 'http://127.0.0.1:3101';
const executablePath = findBrowserExecutable();

assert.ok(executablePath, 'Chrome, Edge, or Chromium is required for this E2E check.');

async function putConfig(patch) {
  const response = await fetch(new URL('/api/appstore/openbot-config', baseUrl), {
    method: 'PUT',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(patch),
  });
  assert.ok(response.ok, `saving config failed: ${response.status}`);
  return (await response.json()).config;
}

async function eventually(check, message, timeoutMs = 20_000) {
  const deadline = Date.now() + timeoutMs;
  let last;
  while (Date.now() < deadline) {
    try {
      if (await check()) return;
    } catch (error) {
      last = error;
    }
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  // What the screen actually said. A bare "never appeared" sends the next
  // person to the browser to find out; this puts the answer in the failure.
  const shown = await page.evaluate(() => document.body.innerText.slice(0, 600)).catch(() => '(unreadable)');
  const detail = `${last ? `${last.message || last} — ` : ''}screen showed:\n${shown}`;
  throw new Error(`${message}: ${detail}`);
}

const browser = await chromium.launch({ executablePath, headless: true });
const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
const seen = (text) => page.getByText(text, { exact: false }).first();

try {
  /*
   * A port nothing is listening on.
   *
   * The setup branch asks the server whether the full OpenBot answers. Left at
   * the default, that probe would reach a real OpenBot on this developer's
   * machine and this test would pass or fail depending on what they happened
   * to have running. Port 1 is privileged and unbound.
   */
  const config = await putConfig({ surface: null, appPort: 1 });
  assert.equal(config.installed, true, 'the harness must present OpenBot as installed');
  assert.equal(config.surface, null, 'the deployment must start unasked');

  // ── The question ────────────────────────────────────────────────────────
  await page.goto(new URL('/openbot', baseUrl).toString(), { waitUntil: 'domcontentloaded' });
  await eventually(() => seen('Which one do you want?').isVisible(), 'the first-run question never appeared');
  assert.ok(await seen('Cortex OpenBot').isVisible(), 'both products must be offered');
  assert.ok(await seen('Copilot OpenBot').isVisible(), 'both products must be offered');

  // ── Choosing Copilot lands in Copilot's setup ───────────────────────────
  await page.getByRole('button', { name: 'Set this up' }).click();

  await eventually(
    () => seen('Sign in to CopilotKit').isVisible(),
    "choosing Copilot did not lead to Copilot's setup",
  );
  // The three wrong destinations, named so a regression says which one it is.
  assert.ok(
    !new URL(page.url()).pathname.startsWith('/openbot/settings'),
    'choosing Copilot must not divert to the settings page',
  );
  assert.equal(
    await page.getByText('Start a bot', { exact: false }).count(),
    0,
    "choosing Copilot must not show Cortex's dashboard",
  );
  assert.equal(
    await page.getByText('Bots at once', { exact: false }).count(),
    0,
    'the setup flow must not be the settings page in disguise',
  );

  // The order is the point: the build cannot start before the sign-in.
  const turnOn = page.getByRole('button', { name: 'Turn it on' });
  assert.ok(await turnOn.isDisabled(), 'Turn it on must wait for the sign-in');

  // ── Signing in ticks step one and stays put ─────────────────────────────
  /*
   * The regression that reached a person twice. `available` turns true here,
   * at step one of two — and both earlier versions treated that as "done" and
   * moved the screen out from under them.
   */
  await putConfig({ intelligence: { apiKey: 'cpk-e2e', licenseToken: 'lic-e2e' } });
  await eventually(
    () => seen('Connected.').isVisible(),
    'the sign-in never showed as done',
  );
  assert.ok(
    await seen('Sign in to CopilotKit').isVisible(),
    'signing in must not throw the person out of the setup flow',
  );
  assert.equal(
    await page.getByText('Start a bot', { exact: false }).count(),
    0,
    "signing in must not drop the person onto Cortex's dashboard",
  );
  await eventually(() => turnOn.isEnabled(), 'Turn it on stayed disabled after signing in');

  // ── A fresh load, mid-setup, still lands on the setup ───────────────────
  // Keys saved, app not running: the state a person is in between the two
  // steps. This is where "are the keys saved" gave the wrong answer.
  await page.goto(new URL('/openbot', baseUrl).toString(), { waitUntil: 'domcontentloaded' });
  await eventually(
    () => seen('Sign in to CopilotKit').isVisible(),
    'reloading mid-setup fell back to the wrong screen',
  );

  // ── The way out is not a dead end ──────────────────────────────────────
  await page.getByRole('button', { name: 'Use Cortex OpenBot instead' }).click();
  await eventually(
    () => seen('Start a bot').isVisible(),
    'switching to Cortex OpenBot did not reach its dashboard',
  );

  // ── And choosing Copilot again still works ─────────────────────────────
  // The latch: a decision recorded while this was Cortex must not survive
  // into the next choice, or the setup screen never appears again.
  await putConfig({ surface: 'copilot' });
  await page.goto(new URL('/openbot', baseUrl).toString(), { waitUntil: 'domcontentloaded' });
  await eventually(
    () => seen('Sign in to CopilotKit').isVisible(),
    'choosing Copilot a second time did not reach its setup',
  );

  console.log('OpenBot onboarding E2E passed.');
} finally {
  await page.close().catch(() => {});
  await browser.close().catch(() => {});
}
