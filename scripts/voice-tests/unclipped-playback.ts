/** Local browser regression for complete native playback. No provider/tool results are
 * mocked as acceptance: real-provider/microphone qualification is separate. */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';

const scriptDir = path.dirname(fileURLToPath(import.meta.url));
const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'voice-unclipped-playback-'));
let javascript = '';
const server = http.createServer((req, res) => {
  if (req.url === '/client.js') {
    res.setHeader('Content-Type', 'text/javascript'); res.end(javascript);
  } else if (req.url === '/api/voice/realtime/stop') {
    res.setHeader('Content-Type', 'application/json'); res.end('{}');
  } else { res.end('<title>Local voice input ownership regression</title>'); }
});
const require = createRequire(import.meta.url);
const { chromium } = require('playwright-core');
let browser: any;
let page: any;
try {
  const outfile = path.join(scratch, 'client.js');
  execFileSync(process.execPath, ['build', path.join(scriptDir, 'playback-fixture.ts'),
    '--target', 'browser', '--outfile', outfile], { cwd: path.resolve(scriptDir, '../..'), stdio: 'pipe' });
  javascript = fs.readFileSync(outfile, 'utf8');
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  const macChrome = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
  browser = await chromium.launch({ headless: true,
    executablePath: process.env.CORTEX_VOICE_TEST_BROWSER || (fs.existsSync(macChrome) ? macChrome : undefined),
    args: ['--autoplay-policy=no-user-gesture-required', '--mute-audio'],
  });
  page = await browser.newPage();
  await page.goto('http://127.0.0.1:' + (server.address() as { port: number }).port);
  await page.addScriptTag({ url: '/client.js' });
  await page.evaluate(async () => {
    const g = window as any;
    g.ctx = new AudioContext(); await g.ctx.resume();
    g.analyser = g.ctx.createAnalyser(); const silent = g.ctx.createGain(); silent.gain.value = 0;
    g.analyser.connect(silent); silent.connect(g.ctx.destination);
    const connect = AudioNode.prototype.connect; AudioNode.prototype.connect = function(destination: any, ...args: any[]) { return (connect as any).call(this, destination === g.ctx.destination && this !== silent ? g.analyser : destination, ...args); };
    g.forwarded = [];
    g.dest = g.ctx.createMediaStreamDestination();
    g.tone = g.ctx.createOscillator(); g.tone.frequency.value = 440;
    g.toneGain = g.ctx.createGain(); g.toneGain.gain.value = 0.01;
    g.tone.connect(g.toneGain); g.toneGain.connect(g.dest); g.tone.start();
    g.pc = new RTCPeerConnection();
    g.sender = g.pc.addTrack(g.dest.stream.getAudioTracks()[0], g.dest.stream);
    g.channel = g.pc.createDataChannel('oai-events');
    g.audio = document.createElement('audio'); document.body.append(g.audio);
    g.captures = 0;
    // A virtual getUserMedia source needs a matching virtual device catalog;
    // comparing its synthetic id with the machine's physical microphones
    // would correctly look like the selected input had been removed.
    const settings = g.dest.stream.getAudioTracks()[0].getSettings();
    navigator.mediaDevices.enumerateDevices = async () => [
      { kind: 'audioinput', deviceId: 'default', groupId: settings.groupId || '' },
      { kind: 'audioinput', deviceId: settings.deviceId || 'virtual-input', groupId: settings.groupId || '' },
      { kind: 'audiooutput', deviceId: 'unrelated-output', groupId: 'output' },
    ] as MediaDeviceInfo[];
    navigator.mediaDevices.getUserMedia = async () => { g.captures++; return g.nextCapture || g.client.inputStream; };
    // The same constructor/real browser sender used by the live voice probe.
    g.client = new g.voiceProbe.CodexRealtimeClient(
      { sessionId: 'local-input-ownership', cwd: '', voice: '', voiceFilter: 'off', audioContext: g.ctx },
      { onConnected() {}, onConnectionFailed() {}, onEvent() {}, onRealtimeEvent(raw: string) { g.forwarded.push(JSON.parse(raw)); } },
      g.dest.stream, { input: { kind: 'microphone' }, output: { kind: 'audio-element' } },
      g.pc, g.sender, g.channel, g.audio, null, 'local-input-ownership',
    );
    g.originalReplace = g.sender.replaceTrack.bind(g.sender);
    // A connected local receiver pulls real capture frames. An unconnected
    // sender can still be source-muted during startup, which is not the
    // healthy-input topology case this test exercises.
    g.receiver = new RTCPeerConnection();
    g.receiver.ondatachannel = (event: RTCDataChannelEvent) => { g.remoteChannel = event.channel; };
    g.receiver.addTrack(g.dest.stream.getAudioTracks()[0], g.dest.stream);
    g.receiver.ontrack = (event: RTCTrackEvent) => {
      g.receiverAudio = document.createElement('audio'); g.receiverAudio.muted = true;
      g.receiverAudio.srcObject = event.streams[0] || new MediaStream([event.track]);
      document.body.append(g.receiverAudio); void g.receiverAudio.play();
    };
    const gathered = (pc: RTCPeerConnection) => pc.iceGatheringState === 'complete' ? Promise.resolve()
      : new Promise<void>(resolve => pc.addEventListener('icegatheringstatechange', () => {
        if (pc.iceGatheringState === 'complete') resolve();
      }));
    await g.pc.setLocalDescription(await g.pc.createOffer()); await gathered(g.pc);
    await g.receiver.setRemoteDescription(g.pc.localDescription);
    await g.receiver.setLocalDescription(await g.receiver.createAnswer()); await gathered(g.receiver);
    await g.pc.setRemoteDescription(g.receiver.localDescription);
  });
  await page.waitForFunction(() => {
    const g = window as any;
    return g.pc.connectionState === 'connected' && g.remoteChannel?.readyState === 'open' && !g.client.inputStream.getAudioTracks()[0].muted;
  });
  for (const filter of ['off', 'cinematic']) {
    if (filter === 'cinematic') {
      await page.evaluate(() => (window as any).client.setVoiceFilter('cinematic'));
      await page.waitForFunction(() => (window as any).client.cinematicFilterOwnsOutput);
    }
    const result = await page.evaluate(async (filter: string) => {
      const g = window as any;
      const send = async (value: any) => {
        const before = g.forwarded.length; g.remoteChannel.send(JSON.stringify(value));
        for (let i = 0; i < 50 && g.forwarded.length === before; i++) await new Promise(r => setTimeout(r, 5));
        if (g.forwarded.length !== before + 1) throw Error('Native speech frame was dropped: ' + value.type);
        await new Promise(r => setTimeout(r, 100));
        if (g.client.effectiveOutputMuted) throw Error('Delegation metadata muted native speech');
        if (filter === 'off' && g.audio.muted) throw Error('Raw output element was sealed');
      };
      const userId = 'user-' + filter, assistant = 'preface-' + filter;
      await send({ type: 'turn.created', turn: { id: userId, role: 'user', transcript: 'Read the history' } });
      await send({ type: 'delegation.created', item: { user_bidi_turn_id: userId } });
      await send({ type: 'output_transcript.added', item: { text: 'Let me review your important instructions ' } });
      await send({ type: 'turn.created', turn: { id: assistant, role: 'assistant', transcript: 'Let me review' } });
      const before = Date.now();
      await new Promise(r => setTimeout(r, 200));
      const leading = new Float32Array(g.analyser.fftSize); g.analyser.getFloatTimeDomainData(leading);
      const preambleRms = Math.sqrt(leading.reduce((sum, x) => sum + x*x, 0) / leading.length);
      g.client.handleEventLine(JSON.stringify({ type: 'speech_result_available', userTurnSeq: 1 }));
      await send({ type: 'output_transcript.added', item: { text: 'again.' } });
      await send({ type: 'turn.done', turn: { id: assistant, role: 'assistant', transcript: 'Let me review your important instructions again.' } });
      await send({ type: 'session.context.appended' });
      await send({ type: 'output_transcript.added', item: { text: 'The last cycle is 47 seconds.' } });
      g.client.setOutputMuted(true);
      g.client.handleEventLine(JSON.stringify({ type: 'speech_result_available', userTurnSeq: 1 }));
      g.remoteChannel.send(JSON.stringify({ type: 'output_transcript.added', item: { text: 'Text while Deaf' } }));
      await new Promise(r => setTimeout(r, 200));
      const deaf = g.client.effectiveOutputMuted;
      let deafRms = 0;
      if (filter === 'cinematic') {
        const data = new Float32Array(g.analyser.fftSize); g.analyser.getFloatTimeDomainData(data);
        deafRms = Math.sqrt(data.reduce((sum, x) => sum + x*x, 0) / data.length);
      }
      g.client.setOutputMuted(false); await new Promise(r => setTimeout(r, 200));
      let resumedRms = 0;
      if (filter === 'cinematic') {
        const data = new Float32Array(g.analyser.fftSize); g.analyser.getFloatTimeDomainData(data);
        resumedRms = Math.sqrt(data.reduce((sum, x) => sum + x*x, 0) / data.length);
      }
      return { filter, preambleRms, deaf, deafRms, resumedRms, unmuted: !g.client.effectiveOutputMuted, observed: g.forwarded.length, before };
    }, filter);
    assert.equal(result.deaf, true); assert.equal(result.unmuted, true);
    if (filter === 'cinematic') {
      assert.ok(result.preambleRms > 0.001, JSON.stringify(result));
      assert.ok(result.deafRms < 0.00001, JSON.stringify(result));
      assert.ok(result.resumedRms > 0.001, JSON.stringify(result));
    }
    console.log('Unclipped native playback', JSON.stringify(result));
  }
  console.log('Voice playback: leading chunks, mid-sentence result, full forwarding and manual Deaf/Undeaf passed in raw and DSP modes (local real WebRTC; provider acceptance separate).');
} finally {
  if (page) await page.evaluate(async () => {
    const g = window as any; await g.client?.destroy(); g.receiver?.close();
    g.receiverAudio?.pause(); g.receiverAudio?.remove(); await g.ctx?.close();
  }).catch(() => {});
  await browser?.close(); server.closeAllConnections();
  await new Promise<void>(resolve => server.close(() => resolve()));
  fs.rmSync(scratch, { recursive: true, force: true });
}
