/** Build with Bun, then run browser automation in Node 22 on Windows. */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';

const { values } = parseArgs({ options: {
  wav: { type: 'string' }, browser: { type: 'string' }, bun: { type: 'string' },
  output: { type: 'string' },
} });
const [major, minor] = process.versions.node.split('.').map(Number);
if (major !== 22 || minor < 12) throw new Error('Run this verifier with Node 22.12+ (Node 22 LTS).');
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const output = values.output ? path.resolve(values.output) : fs.mkdtempSync(path.join(os.tmpdir(), 'cortex-voice-test-'));
fs.mkdirSync(output, { recursive: true });
const browser = values.browser || [
  process.env.CORTEX_VOICE_TEST_BROWSER,
  path.join(process.env.ProgramFiles || 'C:/Program Files', 'Google/Chrome/Application/chrome.exe'),
  path.join(process.env['ProgramFiles(x86)'] || 'C:/Program Files (x86)', 'Microsoft/Edge/Application/msedge.exe'),
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  '/usr/bin/chromium', '/usr/bin/chromium-browser', '/usr/bin/google-chrome',
].find(candidate => candidate && fs.existsSync(candidate));
if (!browser || !fs.existsSync(browser)) throw new Error('Chrome/Chromium was not found; pass --browser with its executable path.');
const wav = path.join(output, 'request.wav');
const request = 'Please find the browser tool and read the title of the test page.';
const report = { status: 'running', startedAt: new Date().toISOString(),
  scope: 'real WebRTC speech and production playback client; fixture host cues/results; no physical microphone or durable provider task',
  personas: ['cortex', 'jarvis'], request, node: process.version, sources: {},
};
for (const relative of ['lib/voice/realtime-speech-gate.ts', 'lib/voice/codex-realtime-client.ts',
  'lib/voice/codex-realtime-session.ts', 'lib/voice/persona.ts', 'lib/voice/relay-progress.ts']) {
  report.sources[relative] = createHash('sha256').update(fs.readFileSync(path.join(root, relative))).digest('hex');
}
const writeReport = () => fs.writeFileSync(path.join(output, 'report.json'), JSON.stringify(report, null, 2));
writeReport();
console.log(`Voice test evidence: ${output}`);

try {
  if (values.wav) fs.copyFileSync(path.resolve(values.wav), wav);
  else if (process.platform === 'win32') {
    // Generate a fixed synthetic request into a file; never use the microphone.
    const ps = `
$speaker = New-Object -ComObject SAPI.SpVoice
$stream = New-Object -ComObject SAPI.SpFileStream
$stream.Format.Type = 22
$stream.Open($env:CORTEX_VOICE_TEST_WAV, 3, $false)
$speaker.AudioOutputStream = $stream
$speaker.Speak('${request}') | Out-Null
$stream.Close()
`;
    const generated = spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', ps], {
      env: { ...process.env, CORTEX_VOICE_TEST_WAV: wav }, windowsHide: true,
      encoding: 'utf8', timeout: 30_000,
    });
    if (generated.status !== 0 || !fs.existsSync(wav)) throw new Error(`Could not create synthetic speech: ${generated.stderr || generated.error}`);
  } else throw new Error(`Pass --wav with a recording of: ${request}`);
  for (const [entry, target, filename] of [
    ['scripts/voice-tests/playback-fixture.ts', 'browser', 'client-fixture.js'],
    ['scripts/voice-tests/live-playback.ts', 'node', 'probe.mjs'],
  ]) {
    const built = spawnSync(values.bun || 'bun', ['build', path.join(root, entry), `--target=${target}`,
      '--format=esm', `--outfile=${path.join(output, filename)}`], {
      cwd: root, encoding: 'utf8', windowsHide: true, timeout: 30_000,
    });
    if (built.status !== 0) throw new Error(`Could not build ${entry}: ${built.stderr || built.error}`);
  }
  process.env.CORTEX_VOICE_TEST_ROOT = root;
  process.env.CORTEX_VOICE_TEST_OUTPUT = output;
  process.env.CORTEX_VOICE_TEST_BROWSER = browser;
  // Import from this distinct launcher, so bundled compatibility helpers do
  // not mistake the bundle for their own standalone script entry point.
  await import(pathToFileURL(path.join(output, 'probe.mjs')).href);
  report.status = 'passed';
  console.log('PASS: Cortex and Jarvis spoken-task playback');
} catch (error) {
  report.status = 'failed';
  report.error = error instanceof Error ? error.message : String(error);
  process.exitCode = 1;
  console.error(report.error);
} finally {
  report.completedAt = new Date().toISOString();
  writeReport();
}
