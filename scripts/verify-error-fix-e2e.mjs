import assert from 'node:assert/strict';
import fs from 'node:fs';
import { chromium } from 'playwright-core';
import { findBrowserExecutable } from './lib/verification-platform.mjs';

const baseUrl = process.env.CORTEX_E2E_URL || 'http://127.0.0.1:3101';
const executablePath = findBrowserExecutable();

assert.ok(executablePath, 'Chrome, Edge, or Chromium is required for this E2E check.');

const forcedError = 'E2E forced search failure: missing path /tmp/cortex-e2e-missing-file.txt';
const genericError = 'Search failed because the remote service is unavailable';
let fixPayload;
let fixRequests = 0;

const browser = await chromium.launch({ executablePath, headless: true });
const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });

try {
  await page.route('**/api/knowledge-graph/conversation-search?*', async (route) => {
    const error = route.request().url().includes('generic-error') ? genericError : forcedError;
    await route.fulfill({
      status: 500,
      contentType: 'application/json',
      body: JSON.stringify({ error }),
    });
  });

  await page.route('**/api/error-fix', async (route) => {
    fixRequests += 1;
    fixPayload = JSON.parse(route.request().postData() || '{}');
    if (fixRequests === 2) {
      await new Promise((resolve) => setTimeout(resolve, 1_500));
      await route.fulfill({
        status: 200,
        contentType: 'application/x-ndjson; charset=utf-8',
        body: `${JSON.stringify({ type: 'done', reply: 'Late repair result.' })}\n`,
      }).catch(() => {});
      return;
    }
    const body = [
      JSON.stringify({ type: 'turn', turnId: 'e2e-repair-turn' }),
      JSON.stringify({ type: 'tool', name: 'inspect_file' }),
      JSON.stringify({ type: 'delta', text: 'E2E repair stream started.' }),
      JSON.stringify({ type: 'done', reply: 'E2E repair complete.' }),
      '',
    ].join('\n');
    await route.fulfill({
      status: 200,
      headers: {
        'content-type': 'application/x-ndjson; charset=utf-8',
        'cache-control': 'no-cache',
      },
      body,
    });
  });

  await page.goto(baseUrl, { waitUntil: 'domcontentloaded' });
  const searchButton = page.getByRole('button', { name: 'Global search' });
  await searchButton.waitFor();
  await page.waitForFunction((button) => (
    Object.keys(button).some((key) => key.startsWith('__reactProps'))
  ), await searchButton.elementHandle());
  await searchButton.click();
  await page.getByRole('textbox', { name: 'Search query' }).fill('missing fixture');

  const errorBlock = page.getByRole('dialog', { name: 'Global search' }).getByRole('alert');
  await errorBlock.getByText(forcedError, { exact: true }).waitFor();
  await errorBlock.getByText('Global conversation search', { exact: true }).waitFor();

  await errorBlock.getByRole('button', { name: 'Fix with LLM' }).click();
  await errorBlock.getByText('Fix attempt finished', { exact: true }).waitFor();
  const renderedAttempt = await errorBlock.innerText();
  assert.match(renderedAttempt, /Running inspect_file\.\.\./);
  assert.match(renderedAttempt, /E2E repair stream started\./);

  assert.equal(fixRequests, 1, 'The repair endpoint should be called exactly once for the completed attempt.');
  assert.equal(fixPayload?.errorContext?.message, forcedError);
  assert.equal(fixPayload?.errorContext?.operation, 'Global conversation search');
  assert.match(fixPayload?.errorContext?.message || '', /\/tmp\/cortex-e2e-missing-file\.txt/);

  await errorBlock.getByRole('button', { name: 'Fix with LLM' }).click();
  const stopButton = errorBlock.getByRole('button', { name: 'Stop' });
  await stopButton.waitFor();
  await stopButton.click();
  await errorBlock.getByText('Fix attempt stopped', { exact: true }).waitFor();
  assert.equal(fixRequests, 2, 'Stopping should abort a second repair request.');

  await page.getByRole('textbox', { name: 'Search query' }).fill('generic-error');
  await errorBlock.getByText(genericError, { exact: true }).waitFor();
  assert.equal(
    await errorBlock.getByRole('button', { name: 'Fix with LLM' }).count(),
    0,
    'Generic remote errors must not offer a full-access repair.',
  );

  const rejectedResponse = await fetch(`${baseUrl}/api/error-fix`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ errorContext: { message: genericError } }),
  });
  assert.equal(rejectedResponse.status, 422, 'The server must reject uncertain repair requests.');

  console.log('PASS: forced app error renders in the shared fixable error block');
  console.log('PASS: missing path and operation are sent to /api/error-fix');
  console.log('PASS: streamed tool and text events render to a finished fix attempt');
  console.log('PASS: Stop aborts a running fix attempt and updates its status');
  console.log('PASS: generic remote errors have no fix button and are rejected by the server');
  console.log('PASS: the repair agent was mocked, so this test made no machine changes');
} finally {
  await browser.close();
}
