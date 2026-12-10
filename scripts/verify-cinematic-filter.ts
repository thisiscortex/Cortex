/**
 * Deterministic latency and wiring check for the cinematic realtime-voice
 * filter. Bun bundles a tiny browser entry, then Electron renders the exact
 * production graph in an OfflineAudioContext. No microphone or network is
 * involved.
 */
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

interface LatencyMeasurement {
  firstNonZeroSample: number;
  latencyMs: number;
  peak: number;
}

interface CharacterMeasurement {
  enabledRms: number;
  bypassRms: number;
  differenceRms: number;
  differenceRatio: number;
  alignedDifferenceRms: number;
  alignedDifferenceRatio: number;
  alignmentSamples: number;
  bypassErrorRms: number;
  enabledTailRms: number;
  bypassTailRms: number;
}

interface BrowserResult {
  withCompressor: LatencyMeasurement;
  withoutCompressor: LatencyMeasurement;
  withoutImpulseResponse: LatencyMeasurement;
  character: CharacterMeasurement;
}

const SAMPLE_RATE = 48_000;
const NON_ZERO_THRESHOLD = 1e-7;
const MAX_LATENCY_MS = 10;
const RESULT_MARKER = 'CINEMATIC_FILTER_RESULT:';

const scriptDirectory = path.dirname(fileURLToPath(import.meta.url));
const repositoryRoot = path.resolve(scriptDirectory, '..');
const filterPath = path.join(repositoryRoot, 'lib/voice/cinematic-filter.ts');
const impulseResponsePath = path.join(repositoryRoot, 'lib/voice/impulse-response.ts');
const clientPath = path.join(repositoryRoot, 'lib/voice/codex-realtime-client.ts');

function inspectSource(): void {
  const source = `${fs.readFileSync(filterPath, 'utf8')}\n${fs.readFileSync(impulseResponsePath, 'utf8')}`;
  const clientSource = fs.readFileSync(clientPath, 'utf8');
  const forbiddenNodeNames = [
    ['Audio', 'WorkletNode'].join(''),
    ['Script', 'ProcessorNode'].join(''),
  ];
  for (const nodeName of forbiddenNodeNames) {
    assert.ok(!source.includes(nodeName), `${nodeName} is not allowed in the cinematic filter`);
  }
  assert.match(source, /setTargetAtTime\(/, 'gain changes must be smoothed');
  assert.match(source, /createOscillator\(\)/,
    'the cinematic filter must retain a native-node machine carrier');
  assert.match(source, /primaryModulationDepth\.connect\(primaryRingModulator\.gain\)/,
    'the 96 Hz carrier must ring-modulate a parallel voice branch');
  assert.match(source, /secondaryModulationDepth\.connect\(secondaryRingModulator\.gain\)/,
    'the low carrier must retain the reference electrical texture');
  assert.match(source, /const PRIMARY_MACHINE_CARRIER_HZ = 96/,
    'the primary carrier must separate audible sidebands from speech harmonics');
  assert.match(source, /const ROBOT_DRY_LEVEL = 0\.82/,
    'the metallic preset must keep intelligible processed speech dominant');
  assert.match(source, /const PRIMARY_MACHINE_MIX_LEVEL = 0\.17/,
    'the audible sideband branch must remain bounded');
  assert.match(source, /metallicFizzCurve/,
    'the metallic preset must include speech-shaped quantized fizz');
  assert.match(source, /COMB_DELAY_ONE_SECONDS = 0\.00135/,
    'the metallic preset must include the measured short comb resonance');
  assert.match(source, /impulseResponse: null/,
    'the first dry/robot phrase must not wait for the optional room IR');
  assert.match(source, /void this\.impulseResponsePromise\.then/,
    'the room IR must join the already-audible graph asynchronously');
  assert.match(source, /CONTEXT_RESUME_TIMEOUT_MS = 1_500/,
    'a hanging AudioContext resume must fall back instead of leaving first audio silently muted');
  assert.match(source, /withinResumeDeadline\(this\.resumePromise\)/,
    'the first graph handoff must bound its context-resume wait');
  assert.match(source, /enabled \? PRIMARY_MACHINE_MIX_LEVEL : 0/,
    'true bypass must fade the primary sideband branch fully to zero');
  assert.match(source, /enabled \? FIZZ_MIX_LEVEL : 0/,
    'true bypass must fade the speech-shaped fizz fully to zero');
  assert.match(source, /context\.close\(\)/, 'destroy must close its AudioContext');
  assert.match(source, /addEventListener\('statechange'/,
    'the live filter must observe a suspended/interrupted AudioContext');
  assert.match(source, /removeEventListener\('statechange'/,
    'destroy must detach the AudioContext state observer');
  assert.match(clientSource, /cinematicContextFallback/,
    'the client must retain an explicit context-loss fallback state');
  assert.match(clientSource, /this\.restoreElementOutput\(\)/,
    'context loss must restore the authoritative audio element');
  assert.match(clientSource, /cinematicPending \|\| this\.effectiveOutputMuted/,
    'the raw element must stay muted while a cinematic graph is attaching');
  assert.match(clientSource, /this\.voiceFilter === 'cinematic' && this\.cinematicFilter/,
    'reapplying an unmuted output state must not reopen raw audio during graph attach');
  assert.match(clientSource, /new MediaStream\(\[event\.track\]\)/,
    'a remote audio-track replacement must rebuild the filter source stream');
  assert.match(clientSource, /const graphOwnsRawBypass = this\.cinematicFilterOwnsOutput/,
    'a graph-owned Off bypass must follow a replacement remote track');
  assert.match(clientSource, /cinematicPending \|\| graphOwnsRawBypass/,
    'track replacement must reactivate both the cinematic graph and its raw bypass');
}

function browserEntrySource(): string {
  return `
import { createCinematicFilterGraph } from ${JSON.stringify(filterPath)};
import { renderCinematicImpulseResponse } from ${JSON.stringify(impulseResponsePath)};

const SAMPLE_RATE = ${SAMPLE_RATE};
const NON_ZERO_THRESHOLD = ${NON_ZERO_THRESHOLD};
const FRAME_COUNT = Math.ceil(SAMPLE_RATE * 1.1);
const SPEECH_END_SECONDS = 0.52;
const TAIL_START_SECONDS = 0.62;
const TAIL_END_SECONDS = 1.02;

function firstAudibleSample(buffer) {
  let first = -1;
  let peak = 0;
  for (let channel = 0; channel < buffer.numberOfChannels; channel += 1) {
    const samples = buffer.getChannelData(channel);
    for (let index = 0; index < samples.length; index += 1) {
      const magnitude = Math.abs(samples[index]);
      peak = Math.max(peak, magnitude);
      if (first === -1 && magnitude > NON_ZERO_THRESHOLD) first = index;
      else if (magnitude > NON_ZERO_THRESHOLD && index < first) first = index;
    }
  }
  if (first < 0) throw new Error('Cinematic filter rendered an all-zero buffer');
  return {
    firstNonZeroSample: first,
    latencyMs: first / SAMPLE_RATE * 1000,
    peak,
  };
}

async function measure(impulseResponse, includeCompressor) {
  const context = new OfflineAudioContext(2, FRAME_COUNT, SAMPLE_RATE);
  const input = context.createBuffer(1, FRAME_COUNT, SAMPLE_RATE);
  input.getChannelData(0)[0] = 1;
  const source = context.createBufferSource();
  source.buffer = input;
  const graph = createCinematicFilterGraph(context, source, context.destination, {
    enabled: true,
    muted: false,
    impulseResponse,
    includeCompressor,
  });
  source.start(0);
  const rendered = await context.startRendering();
  graph.disconnect();
  return firstAudibleSample(rendered);
}

function speechLikeSamples() {
  const samples = new Float32Array(FRAME_COUNT);
  let phase = 0;
  for (let index = 0; index < samples.length; index += 1) {
    const time = index / SAMPLE_RATE;
    if (time >= SPEECH_END_SECONDS) continue;
    const attack = Math.min(1, time / 0.025);
    const release = Math.min(1, (SPEECH_END_SECONDS - time) / 0.045);
    const syllable = 0.62 + 0.38 * Math.max(0, Math.sin(2 * Math.PI * 3.4 * time));
    const fundamental = 132 + 17 * Math.sin(2 * Math.PI * 1.7 * time);
    phase += 2 * Math.PI * fundamental / SAMPLE_RATE;
    const voiced = 0.72 * Math.sin(phase)
      + 0.23 * Math.sin(phase * 2)
      + 0.11 * Math.sin(phase * 3);
    const consonantGate = (time > 0.115 && time < 0.17) || (time > 0.335 && time < 0.39)
      ? Math.sin(Math.PI * ((time % 0.22) / 0.055)) ** 2
      : 0;
    const consonant = consonantGate * Math.sin(2 * Math.PI * 2_650 * time);
    samples[index] = 0.2 * attack * release * syllable * (voiced + 0.2 * consonant);
  }
  return samples;
}

async function renderSpeech(samples, enabled, impulseResponse) {
  const context = new OfflineAudioContext(2, FRAME_COUNT, SAMPLE_RATE);
  const input = context.createBuffer(1, FRAME_COUNT, SAMPLE_RATE);
  input.copyToChannel(samples, 0);
  const source = context.createBufferSource();
  source.buffer = input;
  const graph = createCinematicFilterGraph(context, source, context.destination, {
    enabled,
    muted: false,
    impulseResponse,
    includeCompressor: false,
  });
  source.start(0);
  const rendered = await context.startRendering();
  graph.disconnect();
  return rendered.getChannelData(0);
}

function rms(samples, startFrame, endFrame) {
  let sum = 0;
  let count = 0;
  for (let index = startFrame; index < endFrame; index += 1) {
    sum += samples[index] * samples[index];
    count += 1;
  }
  return Math.sqrt(sum / Math.max(1, count));
}

function differenceRms(left, right, startFrame, endFrame) {
  let sum = 0;
  let count = 0;
  for (let index = startFrame; index < endFrame; index += 1) {
    const difference = left[index] - right[index];
    sum += difference * difference;
    count += 1;
  }
  return Math.sqrt(sum / Math.max(1, count));
}

function alignedCharacterDifference(enabled, bypass, startFrame, endFrame) {
  const maxLag = Math.floor(SAMPLE_RATE * 0.006);
  let bestLag = 0;
  let bestCorrelation = -1;
  for (let lag = 0; lag <= maxLag; lag += 1) {
    let dot = 0;
    let enabledEnergy = 0;
    let bypassEnergy = 0;
    for (let index = startFrame; index < endFrame; index += 1) {
      const enabledSample = enabled[index + lag];
      const bypassSample = bypass[index];
      dot += enabledSample * bypassSample;
      enabledEnergy += enabledSample * enabledSample;
      bypassEnergy += bypassSample * bypassSample;
    }
    const correlation = Math.abs(dot) / Math.sqrt(Math.max(
      NON_ZERO_THRESHOLD,
      enabledEnergy * bypassEnergy,
    ));
    if (correlation > bestCorrelation) {
      bestCorrelation = correlation;
      bestLag = lag;
    }
  }

  let dot = 0;
  let enabledEnergy = 0;
  for (let index = startFrame; index < endFrame; index += 1) {
    const enabledSample = enabled[index + bestLag];
    dot += enabledSample * bypass[index];
    enabledEnergy += enabledSample * enabledSample;
  }
  const levelMatch = dot / Math.max(NON_ZERO_THRESHOLD, enabledEnergy);
  let differenceEnergy = 0;
  let bypassEnergy = 0;
  let count = 0;
  for (let index = startFrame; index < endFrame; index += 1) {
    const bypassSample = bypass[index];
    const difference = enabled[index + bestLag] * levelMatch - bypassSample;
    differenceEnergy += difference * difference;
    bypassEnergy += bypassSample * bypassSample;
    count += 1;
  }
  const alignedDifferenceRms = Math.sqrt(differenceEnergy / Math.max(1, count));
  const referenceRms = Math.sqrt(bypassEnergy / Math.max(1, count));
  return {
    alignedDifferenceRms,
    alignedDifferenceRatio: alignedDifferenceRms / Math.max(referenceRms, NON_ZERO_THRESHOLD),
    alignmentSamples: bestLag,
  };
}

async function measureCharacter(impulseResponse) {
  const input = speechLikeSamples();
  const enabledDry = await renderSpeech(input, true, null);
  const bypass = await renderSpeech(input, false, null);
  const enabledWithRoom = await renderSpeech(input, true, impulseResponse);
  const activeStart = Math.floor(SAMPLE_RATE * 0.04);
  const activeEnd = Math.floor(SAMPLE_RATE * SPEECH_END_SECONDS);
  const tailStart = Math.floor(SAMPLE_RATE * TAIL_START_SECONDS);
  const tailEnd = Math.floor(SAMPLE_RATE * TAIL_END_SECONDS);
  const enabledRms = rms(enabledDry, activeStart, activeEnd);
  const bypassRms = rms(bypass, activeStart, activeEnd);
  const characterDifference = differenceRms(enabledDry, bypass, activeStart, activeEnd);
  const alignedDifference = alignedCharacterDifference(
    enabledDry,
    bypass,
    activeStart,
    activeEnd - Math.floor(SAMPLE_RATE * 0.01),
  );
  return {
    enabledRms,
    bypassRms,
    differenceRms: characterDifference,
    differenceRatio: characterDifference / Math.max(enabledRms, bypassRms, NON_ZERO_THRESHOLD),
    ...alignedDifference,
    bypassErrorRms: differenceRms(bypass, input, 0, FRAME_COUNT),
    enabledTailRms: rms(enabledWithRoom, tailStart, tailEnd),
    bypassTailRms: rms(bypass, tailStart, tailEnd),
  };
}

try {
  const impulseResponse = await renderCinematicImpulseResponse(SAMPLE_RATE);
  const withoutCompressor = await measure(impulseResponse, false);
  const withCompressor = await measure(impulseResponse, true);
  const withoutImpulseResponse = await measure(null, true);
  const character = await measureCharacter(impulseResponse);
  document.body.textContent = JSON.stringify({
    withCompressor,
    withoutCompressor,
    withoutImpulseResponse,
    character,
  });
  document.body.dataset.state = 'done';
} catch (error) {
  document.body.textContent = JSON.stringify({
    error: error instanceof Error ? error.message : String(error),
    stack: error instanceof Error ? error.stack : null,
  });
  document.body.dataset.state = 'done';
}
`;
}

function electronMainSource(htmlPath: string): string {
  return `
const { app, BrowserWindow } = require('electron');

app.whenReady().then(async () => {
  const window = new BrowserWindow({
    show: false,
    webPreferences: { contextIsolation: true, nodeIntegration: false, sandbox: true },
  });
  await window.loadFile(${JSON.stringify(htmlPath)});
  const payload = await window.webContents.executeJavaScript(\`
    new Promise((resolve, reject) => {
      const read = () => {
        if (document.body.dataset.state === 'done') {
          observer.disconnect();
          resolve(document.body.textContent || '');
        }
      };
      const observer = new MutationObserver(read);
      observer.observe(document.body, { attributes: true, childList: true, subtree: true });
      read();
      setTimeout(() => {
        observer.disconnect();
        reject(new Error('Offline audio render timed out'));
      }, 30000);
    })
  \`, true);
  process.stdout.write(${JSON.stringify(RESULT_MARKER)} + Buffer.from(payload).toString('base64') + '\\n');
  window.destroy();
  app.quit();
}).catch((error) => {
  console.error(error && error.stack ? error.stack : error);
  app.exit(1);
});
`;
}

function runBrowserMeasurement(): BrowserResult {
  const temporaryDirectory = fs.mkdtempSync(path.join(os.tmpdir(), 'cortex-cinematic-filter-'));
  try {
    const entryPath = path.join(temporaryDirectory, 'entry.ts');
    const bundlePath = path.join(temporaryDirectory, 'entry.js');
    const htmlPath = path.join(temporaryDirectory, 'index.html');
    const mainPath = path.join(temporaryDirectory, 'main.cjs');
    fs.writeFileSync(entryPath, browserEntrySource());
    fs.writeFileSync(htmlPath, '<!doctype html><body data-state="pending"><script type="module" src="./entry.js"></script></body>');
    fs.writeFileSync(mainPath, electronMainSource(htmlPath));

    const build = spawnSync(process.execPath, [
      'build',
      entryPath,
      '--target=browser',
      '--format=esm',
      `--outfile=${bundlePath}`,
    ], {
      cwd: repositoryRoot,
      encoding: 'utf8',
      timeout: 30_000,
    });
    assert.equal(build.status, 0, `Could not bundle cinematic verifier:\n${build.stderr || build.stdout}`);

    const electronPath = createRequire(import.meta.url)('electron') as string;
    const environment: NodeJS.ProcessEnv = {
      ...process.env,
      ELECTRON_DISABLE_SECURITY_WARNINGS: 'true',
    };
    delete environment.ELECTRON_RUN_AS_NODE;
    const run = spawnSync(electronPath, [mainPath], {
      cwd: temporaryDirectory,
      encoding: 'utf8',
      env: environment,
      timeout: 60_000,
    });
    assert.equal(
      run.status,
      0,
      `Electron cinematic verifier failed (${run.error?.message || run.signal || 'unknown exit'}):\n${run.stderr || run.stdout}`,
    );
    const encoded = run.stdout.match(new RegExp(`${RESULT_MARKER}([A-Za-z0-9+/=]+)`))?.[1];
    assert.ok(encoded, `Electron cinematic verifier returned no result:\n${run.stdout}\n${run.stderr}`);
    const decoded = JSON.parse(Buffer.from(encoded, 'base64').toString('utf8')) as BrowserResult & {
      error?: string;
      stack?: string;
    };
    assert.ok(!decoded.error, decoded.stack || decoded.error);
    return decoded;
  } finally {
    fs.rmSync(temporaryDirectory, { recursive: true, force: true, maxRetries: 8, retryDelay: 100 });
  }
}

inspectSource();
const result = runBrowserMeasurement();
const { withCompressor, withoutCompressor, withoutImpulseResponse, character } = result;

assert.ok(withCompressor.firstNonZeroSample >= 0, 'compressor graph was silent');
assert.ok(withoutCompressor.firstNonZeroSample >= 0, 'bypass graph was silent');
assert.ok(withoutImpulseResponse.firstNonZeroSample >= 0, 'dry graph was silent while its convolver buffer was empty');
assert.ok(withCompressor.peak > NON_ZERO_THRESHOLD, 'compressor graph was effectively silent');
assert.ok(withoutCompressor.peak > NON_ZERO_THRESHOLD, 'bypass graph was effectively silent');
assert.ok(withoutImpulseResponse.peak > NON_ZERO_THRESHOLD, 'empty convolver buffer silenced the dry graph');
assert.ok(
  withCompressor.latencyMs < MAX_LATENCY_MS,
  `Cinematic filter latency ${withCompressor.latencyMs.toFixed(3)} ms must stay below ${MAX_LATENCY_MS} ms`,
);
assert.ok(
  withoutCompressor.latencyMs < MAX_LATENCY_MS,
  `Parallel dry path must not inherit the 22 ms wet pre-delay; measured ${withoutCompressor.latencyMs.toFixed(3)} ms`,
);
assert.ok(
  withoutImpulseResponse.latencyMs < MAX_LATENCY_MS,
  `An empty convolver buffer must not delay the parallel dry path; measured ${withoutImpulseResponse.latencyMs.toFixed(3)} ms`,
);
assert.ok(character.enabledRms > NON_ZERO_THRESHOLD, 'speech-like enabled render was silent');
assert.ok(character.bypassRms > NON_ZERO_THRESHOLD, 'speech-like bypass render was silent');
assert.ok(
  character.bypassErrorRms < Math.max(NON_ZERO_THRESHOLD, character.bypassRms * 0.000_01),
  `Disabled filter must remain a true dry bypass; error RMS ${character.bypassErrorRms}`,
);
assert.ok(
  character.differenceRatio > 0.03,
  `Enabled filter needs measurable machine character; normalized difference ${character.differenceRatio.toFixed(4)}`,
);
assert.ok(
  character.alignedDifferenceRatio > 0.3,
  `Robot character must remain measurable after latency and level matching; normalized difference ${character.alignedDifferenceRatio.toFixed(4)}`,
);
assert.ok(
  character.enabledTailRms > Math.max(
    NON_ZERO_THRESHOLD * 10,
    character.bypassTailRms + character.enabledRms * 0.000_1,
  ),
  `Enabled room tail ${character.enabledTailRms} must rise clearly above bypass ${character.bypassTailRms}`,
);

const compressorShareMs = withCompressor.latencyMs - withoutCompressor.latencyMs;
console.log(`PASS: cinematic filter latency ${withCompressor.latencyMs.toFixed(3)} ms (< ${MAX_LATENCY_MS} ms)`);
console.log(`  compressor bypassed: ${withoutCompressor.latencyMs.toFixed(3)} ms`);
console.log(`  compressor contribution: ${compressorShareMs.toFixed(3)} ms`);
console.log(`  empty convolver dry path: ${withoutImpulseResponse.latencyMs.toFixed(3)} ms`);
console.log(`  first audible sample: ${withCompressor.firstNonZeroSample} @ ${SAMPLE_RATE} Hz`);
console.log(`  enabled/bypass character difference: ${(character.differenceRatio * 100).toFixed(2)}%`);
console.log(`  latency/level-matched character difference: ${(character.alignedDifferenceRatio * 100).toFixed(2)}% (${character.alignmentSamples} samples aligned)`);
console.log(`  enabled room tail RMS: ${character.enabledTailRms.toExponential(3)} (bypass ${character.bypassTailRms.toExponential(3)})`);
