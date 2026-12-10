/** Live synthetic speech proof. Host cues/results are fixtures; physical media and provider execution are separate checks. */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { spawn, execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { findCodexBin } from '../../lib/paths';
import { codexBrowserDisabledConfig } from '../../lib/codex-browser-policy';
import { composeRealtimePrompt, realtimeInitialItems } from '../../lib/voice/persona';
import { RELAY_INSTRUCTIONS, RELAY_TOOLS, realtimeRelayProcessEnv } from '../../lib/voice/realtime-relay-tools';
import { REALTIME_FEATURE_CONFIG, realtimeStartParams, defaultRealtimeVoice } from '../../lib/voice/codex-realtime-protocol';
import { JsonRpcHarness, voicesFrom } from '../verify-codex-realtime-voice';

const repo = process.env.CORTEX_VOICE_TEST_ROOT!;
const scratch = process.env.CORTEX_VOICE_TEST_OUTPUT!;
// Ordinary/overlap exercise single-result delivery. Legacy mode deliberately
// injects extra host speech/result context as a separate stress probe.
const overlap = process.env.CORTEX_VOICE_TEST_MODE === 'overlap';
const ordinary = overlap || process.env.CORTEX_VOICE_TEST_MODE === 'ordinary';
const require = createRequire(path.join(repo, 'package.json'));
const { chromium } = require('playwright-core');
const delay = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));
const server = http.createServer((req, res) => {
  if (req.url === '/client-fixture.js') { res.setHeader('Content-Type', 'text/javascript'); res.end(fs.readFileSync(path.join(scratch, 'client-fixture.js'))); return; }
  if (req.url?.startsWith('/api/')) { res.setHeader('Content-Type', 'application/json'); res.end('{}'); return; }
  res.setHeader('Content-Type', 'text/html'); res.end('<!doctype html><title>Voice probe</title>');
});
await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
let browser: any = null;
let child: ReturnType<typeof spawn> | null = null;
let watchdog: ReturnType<typeof setTimeout> | undefined;
let stopOwnedChild = () => {};
const audio = fs.readFileSync(path.join(scratch, 'request.wav')).toString('base64');

try {
  browser = await chromium.launch({ executablePath: process.env.CORTEX_VOICE_TEST_BROWSER, headless: true,
    args: ['--autoplay-policy=no-user-gesture-required', '--mute-audio'], timeout: 30_000 });
  console.log('Isolated browser ready');
  const ownedChild = spawn(findCodexBin(), ['app-server', '-c', REALTIME_FEATURE_CONFIG, '-c', 'mcp_servers={}',
    ...codexBrowserDisabledConfig().flatMap((entry: string) => ['-c', entry])],
    { cwd: scratch, env: { ...realtimeRelayProcessEnv(), NODE_ENV: process.env.NODE_ENV ?? 'test' }, stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true });
  child = ownedChild;
  stopOwnedChild = () => {
    if (ownedChild.exitCode !== null || ownedChild.signalCode !== null) return;
    if (process.platform === 'win32') {
      try { execFileSync('taskkill', ['/PID', String(ownedChild.pid), '/T', '/F'], { stdio: 'ignore', windowsHide: true }); } catch {}
    } else { try { ownedChild.kill('SIGKILL'); } catch {} }
  };
  watchdog = setTimeout(stopOwnedChild, 240_000);
  const rpc = new JsonRpcHarness(child);
  await rpc.request('initialize', { clientInfo: { name: 'cortex-voice-speech-behavior-probe', title: 'Cortex voice speech behavior probe', version: '1.0.0' }, capabilities: { experimentalApi: true } });
  rpc.notify('initialized', {});
  console.log('Dedicated speech app-server ready');
  const voices = voicesFrom(await rpc.request('thread/realtime/listVoices', {}));
  for (const persona of ['cortex', 'jarvis']) {
    const page = await browser.newPage();
    await page.goto(`http://127.0.0.1:${(server.address() as any).port}/`);
    await page.addScriptTag({ url: '/client-fixture.js' });
    const offerSdp = await page.evaluate(async ({wav, persona}: {wav: string; persona: string}) => {
      const g = window as any;
      g.events = [];
      g.forwarded = [];
      g.outputMuteChanges = [];
      g.ctx = new AudioContext();
      await g.ctx.resume();
      const bytes = Uint8Array.from(atob(wav), c => c.charCodeAt(0));
      g.wav = await g.ctx.decodeAudioData(bytes.buffer);
      g.dest = g.ctx.createMediaStreamDestination();
      // Give this synthetic source a quiet noise floor between samples.
      // This fixture choice does not establish DTX as the cause of a stall;
      // independent zero-input runs also completed normally.
      g.silence = g.ctx.createBufferSource();
      const noise = g.ctx.createBuffer(1, g.ctx.sampleRate, g.ctx.sampleRate);
      const samples = noise.getChannelData(0);
      for (let i = 0; i < samples.length; i++) samples[i] = (Math.random() - .5) * .002;
      g.silence.buffer = noise;
      g.silence.loop = true;
      g.silence.connect(g.dest);
      g.silence.start();
      g.pc = new RTCPeerConnection();
      const sender = g.pc.addTrack(g.dest.stream.getAudioTracks()[0], g.dest.stream);
      g.channel = g.pc.createDataChannel('oai-events');
      g.player = document.createElement('audio');
      g.player.autoplay = true;
      document.body.append(g.player);
      let filter = null;
      if (persona === 'jarvis') {
        filter = g.voiceProbe.CinematicFilter.prepare({ audioContext: g.ctx });
        const original = filter.setOutputMuted.bind(filter);
        filter.setOutputMuted = (muted: boolean) => { g.graphMuted = muted; g.outputMuteChanges.push({ at: Date.now(), muted }); original(muted); };
        // Measure the production DSP after its master gain, with physical output sealed.
        g.analyser = g.ctx.createAnalyser();
        const sealed = g.ctx.createGain(); sealed.gain.value = 0;
        g.analyser.connect(sealed); sealed.connect(g.ctx.destination);
        const connect = AudioNode.prototype.connect;
        AudioNode.prototype.connect = function(destination: any, ...args: any[]) {
          return (connect as any).call(this, destination === g.ctx.destination && this !== sealed ? g.analyser : destination, ...args);
        };
        g.levels = [];
        const samples = new Float32Array(g.analyser.fftSize);
        g.levelTimer = setInterval(() => {
          g.analyser.getFloatTimeDomainData(samples);
          const rms = Math.sqrt(samples.reduce((sum, value) => sum + value * value, 0) / samples.length);
          g.levels.push({ at: Date.now(), rms, muted: g.client?.effectiveOutputMuted });
        }, 20);
      }
      g.filter = filter;
      g.client = new g.voiceProbe.CodexRealtimeClient(
        { sessionId: 'synthetic-fixture', cwd: '', voice: '', voiceFilter: persona === 'jarvis' ? 'cinematic' : 'off' },
        { onConnected() {}, onConnectionFailed() {}, onEvent() {}, onRealtimeEvent(raw: string) { g.forwarded.push({ at: Date.now(), ...JSON.parse(raw) }); } },
        g.dest.stream, { input: { kind: 'microphone' }, output: { kind: 'audio-element' } },
        g.pc, sender, g.channel, g.player, filter, 'fixture',
      );
      const onmessage = g.channel.onmessage;
      g.channel.onmessage = (message: any) => {
        onmessage(message);
        try { g.events.push({ at: Date.now(), ...JSON.parse(message.data), effectiveMuted: g.client.effectiveOutputMuted, elementMuted: g.player.muted, graphMuted: g.graphMuted, filterOwns: g.client.cinematicFilterOwnsOutput }); } catch {}
      };
      await g.pc.setLocalDescription(await g.pc.createOffer());
      return g.pc.localDescription.sdp;
    }, { wav: audio, persona });
    const started = await rpc.request('thread/start', { cwd: scratch, ephemeral: true, sandbox: 'read-only', approvalPolicy: 'never', developerInstructions: RELAY_INSTRUCTIONS, dynamicTools: RELAY_TOOLS }) as { thread: { id: string } };
    const threadId = started.thread.id;
    const notificationStart = rpc.notifications.length;
    await rpc.request('thread/realtime/start', realtimeStartParams({ threadId, offerSdp, voice: defaultRealtimeVoice(voices), prompt: composeRealtimePrompt(persona, 'Speak English in this test call.', { progressDelivery: 'host' }), initialItems: [...realtimeInitialItems(persona), { role: 'developer', text: 'For this isolated test, speak English. A host appendSpeech request is an observed status: say its words concisely in English.' }] }));
    const answer = await rpc.waitForNotification(['thread/realtime/sdp', 'thread/realtime/error', 'thread/realtime/closed'], notificationStart);
    assert.equal(answer.method, 'thread/realtime/sdp');
    const answerParams = answer.params as { sdp?: string; answerSdp?: string };
    const answerSdp = answerParams.sdp || answerParams.answerSdp;
    assert.equal(typeof answerSdp, 'string');
    await page.evaluate(async (sdp: string) => { await (window as any).pc.setRemoteDescription({ type: 'answer', sdp }); }, answerSdp);
    await page.waitForFunction(() => (window as any).channel.readyState === 'open' && (window as any).pc.connectionState === 'connected', null, { timeout: 30_000 });
    console.log(`${persona}: WebRTC connected; sending a synthetic spoken request`);
    const callStart = rpc.serverRequests.length;
    const transcriptStart = rpc.notifications.length;
    await page.evaluate(() => { const g = window as any; const source = g.ctx.createBufferSource(); source.buffer = g.wav; source.connect(g.dest); source.start(); });
    const deadline = Date.now() + 90_000;
    let respondedAt = 0;
    let hostSpokenAt = 0;
    let forcedPreambleAt = 0;
    let followupAt = 0;
    let call: any;
    while (Date.now() < deadline) {
      const requests = rpc.serverRequests.slice(callStart);
      const first = requests.find((message: any) => message.method === 'item/tool/call');
      if (first && !call) { call = first; console.log(`${persona}: relay tool received; holding the fixture result for eight seconds`); }
      if (call && !respondedAt) {
        (call as any).observedAt ??= Date.now();
        if (overlap && !followupAt && Date.now() - call.observedAt >= 1_000) {
          followupAt = Date.now();
          const followup = fs.readFileSync(path.join(scratch, 'followup.wav')).toString('base64');
          await page.evaluate(async (wav: string) => {
            const g = window as any;
            const bytes = Uint8Array.from(atob(wav), c => c.charCodeAt(0));
            const source = g.ctx.createBufferSource();
            source.buffer = await g.ctx.decodeAudioData(bytes.buffer);
            source.connect(g.dest); source.start();
          }, followup);
        }
        if (!ordinary && !forcedPreambleAt && Date.now() - call.observedAt >= 1_000) {
          forcedPreambleAt = Date.now();
          // Negative fixture: real generated audio without an observed host cue.
          await rpc.request('thread/realtime/appendSpeech', { threadId, text: 'Let me check that.' });
        }
        if (!ordinary && !hostSpokenAt && Date.now() - call.observedAt >= 4_000) {
          hostSpokenAt = Date.now();
          await page.evaluate((emittedAt: number) => (window as any).client.handleEventLine(JSON.stringify({ type: 'host_speech', userTurnSeq: 1, emittedAt, durationMs: 3_000 })), hostSpokenAt);
          await rpc.request('thread/realtime/appendSpeech', { threadId, text: 'Finding a tool.' });
          console.log(`${persona}: injecting the observed host discovery status`);
        }
        if (Date.now() - call.observedAt >= 8_000) {
          const params = call.params;
          assert.equal(params.namespace, 'cortex_relay');
          assert.equal(params.tool, 'execute_task');
          assert.match(String(params.arguments.request), /browser/i);
          assert.match(String(params.arguments.request), /title|test page/i);
          const result = { status: 'completed', turnId: params.turnId, callId: params.callId, completedAt: Date.now(), summary: 'Fixture result: the browser tool was found. The test page title is Voice fixture page.' };
          respondedAt = Date.now();
          await page.evaluate(() => (window as any).client.handleEventLine(JSON.stringify({ type: 'speech_result_available', userTurnSeq: 1 })));
          console.log(`${persona}: returning the fixture result`);
          rpc.respond(call.id, { success: true, contentItems: [{ type: 'inputText', text: JSON.stringify(result) }] });
          if (!ordinary) await rpc.request('thread/realtime/appendText', { threadId, role: 'user', text: `[BACKEND] RESULT callId=${params.callId} turnId=${params.turnId} status=completed: ${result.summary}` });
        }
      }
      if (respondedAt) {
        const finished = await page.evaluate((after: number) => (window as any).events.some((event: any) => event.type === 'turn.done' && event.turn?.role === 'assistant' && event.at > after && /Voice fixture page/i.test(event.turn?.transcript || '')), respondedAt);
        if (finished) { await delay(3_000); break; }
        if (Date.now() - respondedAt > 30_000) break;
      }
      await delay(100);
    }
    const notifications = rpc.notifications.slice(transcriptStart);
    const events = await page.evaluate(() => (window as any).events);
    const stats = await page.evaluate(async () => [...(await (window as any).pc.getStats()).values()].filter((r: any) => r.type === 'inbound-rtp' && r.kind === 'audio').map((r: any) => ({ packetsReceived: r.packetsReceived, totalAudioEnergy: r.totalAudioEnergy })));
    const playback = await page.evaluate(() => ({ forwarded: (window as any).forwarded, levels: (window as any).levels || [], muteChanges: (window as any).outputMuteChanges }));
    fs.writeFileSync(path.join(scratch, `${persona}-gated-events.json`), JSON.stringify({ respondedAt, hostSpokenAt, calls: rpc.serverRequests.slice(callStart), notifications, events, stats, playback }, null, 2));
    const transcripts = notifications.filter((n: any) => n.method === 'thread/realtime/transcript/done');
    console.log(`${persona}: transcript notifications`, transcripts.map((n: any) => ({ role: n.params.role, text: n.params.text || n.params.transcript })));
    console.log(`${persona}: data-channel event types`, [...new Set(events.map((e: any) => e.type))]);
    console.log(`${persona}: inbound audio`, stats);
    assert(call && respondedAt, 'the spoken request must reach the relay and receive its fixture result');
    assert.equal(rpc.serverRequests.slice(callStart).filter((n: any) => n.method === 'item/tool/call').length, 1, 'a spoken request must delegate exactly once');
    const rawOutput = events.filter((event: any) => event.type === 'output_transcript.added');
    const output = playback.forwarded.filter((event: any) => event.type === 'output_transcript.added');
    const before = output.filter((event: any) => event.at < respondedAt).map((event: any) => event.item?.text || '').join('').trim();
    const after = output.filter((event: any) => event.at >= respondedAt).map((event: any) => event.item?.text || '').join('').trim();
    console.log(`${persona}: speech before result: ${JSON.stringify(before)}; after result: ${JSON.stringify(after)}`);
    if (overlap) assert.match(before, /four|\b4\b/i, 'a second spoken question during tool work must have an audible answer');
    assert.equal(output.map((event: any) => event.item?.text || '').join(''),
      rawOutput.map((event: any) => event.item?.text || '').join(''),
      'every native speech chunk, including leading preface words, must be forwarded whole');
    assert(rawOutput.every((event: any) => !event.effectiveMuted),
      'delegation and result metadata cannot mute native speech');
    if (persona === 'jarvis') {
      assert(playback.levels.some((level: any) => level.at > respondedAt && level.rms > 0.001), 'actual result PCM must traverse the production Jarvis graph');
      if (overlap) assert(playback.levels.some((level: any) => level.at > followupAt && level.at < respondedAt && level.rms > 0.001 && !level.muted), 'the spoken follow-up must produce actual unmuted Jarvis PCM while the tool is pending');

    }
    assert.match(after, /Voice fixture page/i, 'the spoken outcome must include the supplied fixture title');
    assert.doesNotMatch(after, /working on|still working|on it|let me|I['’]ll|you asked/i, 'the final outcome must not be another promise or acknowledgement');
    assert.equal((after.match(/Voice fixture page/gi) || []).length, 1, 'the result must be spoken only once');
    if (ordinary && fs.existsSync(path.join(scratch, 'repeat.wav'))) {
      const repeatAt = Date.now();
      const repeat = fs.readFileSync(path.join(scratch, 'repeat.wav')).toString('base64');
      await page.evaluate(async (wav: string) => {
        const g = window as any;
        const bytes = Uint8Array.from(atob(wav), c => c.charCodeAt(0));
        const source = g.ctx.createBufferSource();
        source.buffer = await g.ctx.decodeAudioData(bytes.buffer);
        source.connect(g.dest); source.start();
      }, repeat);
      await page.waitForFunction((after: number) => (window as any).events.some((event: any) => event.at > after && event.type === 'turn.done' && event.turn?.role === 'assistant'), repeatAt, { timeout: 45_000 });
      const repeated = await page.evaluate((after: number) => (window as any).forwarded.filter((event: any) => event.at > after && event.type === 'output_transcript.added').map((event: any) => event.item?.text || '').join(''), repeatAt);
      assert.match(repeated, /Voice fixture page/i, 'literal result recall must work without duplicating the original result append');
      if (persona === 'jarvis') {
        const audibleRepeat = await page.evaluate((after: number) => (window as any).levels.some((level: any) => level.at > after && level.rms > 0.001 && !level.muted), repeatAt);
        assert(audibleRepeat, 'the repeated answer must contain actual unmuted Jarvis PCM, not text alone');
      }
      assert.equal(rpc.serverRequests.slice(callStart).filter((event: any) => event.method === 'item/tool/call').length, 1, 'literal recall must not run the task again');
      console.log(`${persona}: PASS spoken repeat without another tool call`);
    }
    console.log(`${persona}: PASS speech behavior`);
    await page.evaluate(() => { const g = window as any; g.client.setOutputMuted(true); g.client.handleEventLine(JSON.stringify({ type: 'speech_result_available', userTurnSeq: 1 })); if (!g.client.effectiveOutputMuted) throw new Error('gate overrode user Deaf'); });
    await rpc.request('thread/realtime/stop', { threadId }).catch(() => {});
    await page.evaluate(async () => { const g = window as any; clearInterval(g.levelTimer); g.pc.close(); await g.filter?.destroy(); await g.ctx.close(); });
    await page.close();
  }
} finally {
  clearTimeout(watchdog);
  await browser?.close().catch(() => {});
  await new Promise<void>(resolve => server.close(() => resolve()));
  if (child && child.exitCode === null && child.signalCode === null) {
    child.stdin?.end();
    try { child.kill('SIGTERM'); } catch {}
    await delay(1_000);
    stopOwnedChild();
    if (child.exitCode === null && child.signalCode === null) {
      await Promise.race([new Promise(resolve => child!.once('close', resolve)), delay(2_000)]);
    }
    assert(child.exitCode !== null || child.signalCode !== null, 'the isolated test app-server must stop before reporting success');
  }
}
