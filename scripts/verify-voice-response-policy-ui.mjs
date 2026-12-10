import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { execFileSync } from 'node:child_process';
import { chromium } from 'playwright-core';

const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'voice-response-policy-'));
const executablePath = process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH || [
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  '/usr/bin/chromium',
].find(file => fs.existsSync(file));
let browser;
let server;
try {
  execFileSync('bun', ['build', 'scripts/voice-response-policy-fixture.ts', '--target', 'browser', '--outdir', scratch], { stdio: 'pipe' });
  server = http.createServer((req, res) => {
    if (req.url === '/') {
      res.setHeader('Content-Type', 'text/html');
      res.end('<script type="module" src="/voice-response-policy-fixture.js"></script>');
      return;
    }
    const file = path.join(scratch, path.basename(req.url || ''));
    if (!fs.existsSync(file)) { res.writeHead(404); res.end(); return; }
    res.setHeader('Content-Type', 'text/javascript');
    res.end(fs.readFileSync(file));
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  browser = await chromium.launch({ executablePath, headless: true });
  const page = await browser.newPage();
  await page.goto(`http://127.0.0.1:${server.address().port}`);
  await page.waitForFunction(() => typeof window.verifyVoiceResponsePolicy === 'function');
  const result = await page.evaluate(() => window.verifyVoiceResponsePolicy());
  assert.equal(result.streams, 100);
  assert.deepEqual(result.finalTtsRequests, ['Opened the page.', 'Page ouverte.']);
  // Both renderer entry points use the same tested owner, without feeding deltas to TTS.
  const renderer = fs.readFileSync('components/SessionsApp.tsx', 'utf8');
  assert.equal((renderer.match(/new LocalVoiceTurnPlayback/g) || []).length, 2);
  assert.doesNotMatch(renderer, /voicePlayback\.push\(msg\.text\)/);
  console.log('Voice response policy browser verification passed: 100 streams; production final-only TTS; timer cleanup.');
} finally {
  await browser?.close();
  await new Promise(resolve => server ? server.close(resolve) : resolve());
  fs.rmSync(scratch, { recursive: true, force: true });
}
