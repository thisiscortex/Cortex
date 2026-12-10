/** Local browser regression for capture ownership. No provider/tool results are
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
const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'voice-input-ownership-'));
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
      { sessionId: 'local-input-ownership', cwd: '', voice: '', voiceFilter: 'off' },
      { onConnected() {}, onConnectionFailed() {}, onEvent() {}, onRealtimeEvent() {} },
      g.dest.stream, { input: { kind: 'microphone' }, output: { kind: 'audio-element' } },
      g.pc, g.sender, g.channel, g.audio, null, 'local-input-ownership',
    );
    g.originalReplace = g.sender.replaceTrack.bind(g.sender);
    // A connected local receiver pulls real capture frames. An unconnected
    // sender can still be source-muted during startup, which is not the
    // healthy-input topology case this test exercises.
    g.receiver = new RTCPeerConnection();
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
    return g.pc.connectionState === 'connected' && !g.client.inputStream.getAudioTracks()[0].muted;
  });
  const reused = await page.evaluate(async () => {
    const g = window as any;
    const before = g.captures;
    navigator.mediaDevices.dispatchEvent(new Event('devicechange'));
    await g.client.deviceChangeChain;
    const topologyCaptures = g.captures - before;
    await g.client.replaceInputStream();
    return { topologyCaptures, input: g.client.inputStream.getAudioTracks()[0].readyState, sender: g.sender.track.readyState };
  });
  assert.equal(reused.topologyCaptures, 0, 'unrelated/unknown topology must not reacquire healthy input');
  assert.equal(reused.input, 'live'); assert.equal(reused.sender, 'live');

  await page.evaluate(() => {
    const g = window as any;
    g.client.setInputMuted(true);
    g.nextCapture = g.client.inputStream.clone();
    g.sender.replaceTrack = async (track: MediaStreamTrack) => {
      g.candidate = track; g.enabledAtAttach = track.enabled;
      await g.originalReplace(track); await new Promise(resolve => { g.release = resolve; });
    };
    g.pending = g.client.replaceInputStream();
  });
  await page.waitForFunction(() => typeof (window as any).release === 'function');
  const mute = await page.evaluate(async () => {
    const g = window as any;
    g.client.setInputMuted(false); const unmuted = g.candidate.enabled;
    g.client.setInputMuted(true); const muted = g.candidate.enabled;
    g.release(); await g.pending; g.sender.replaceTrack = g.originalReplace;
    return { atAttach: g.enabledAtAttach, unmuted, muted, final: g.client.inputStream.getAudioTracks()[0].enabled };
  });
  assert.deepEqual(mute, { atAttach: false, unmuted: true, muted: false, final: false });

  const failed = await page.evaluate(async () => {
    const g = window as any;
    const original = g.client.inputStream; g.nextCapture = original.clone();
    g.sender.replaceTrack = async () => { throw new Error('Injected sender rejection'); };
    await g.client.replaceInputStream().catch(() => {}); g.sender.replaceTrack = g.originalReplace;
    return { candidate: g.nextCapture.getAudioTracks()[0].readyState,
      current: g.client.inputStream.getAudioTracks()[0].readyState, same: g.client.inputStream === original };
  });
  assert.deepEqual(failed, { candidate: 'ended', current: 'live', same: true });

  await page.evaluate(() => {
    const g = window as any;
    g.client.setInputMuted(false); g.nextCapture = g.client.inputStream.clone();
    g.sender.replaceTrack = async (track: MediaStreamTrack) => {
      g.candidate = track; await g.originalReplace(track);
      await new Promise(resolve => { g.releaseStop = resolve; });
    };
    g.pending = g.client.replaceInputStream();
  });
  await page.waitForFunction(() => typeof (window as any).releaseStop === 'function');
  const stopped = await page.evaluate(async () => {
    const g = window as any; const original = g.client.inputStream;
    const closing = g.client.destroy(); const immediate = g.candidate.readyState;
    g.releaseStop(); await Promise.all([closing, g.pending]);
    return { immediate, final: g.candidate.readyState, same: g.client.inputStream === original };
  });
  assert.deepEqual(stopped, { immediate: 'ended', final: 'ended', same: true });
  console.log('Voice input ownership: topology, reused track, Mute race, failed replacement and Stop passed (local browser; no provider acceptance claim).');
} finally {
  if (page) await page.evaluate(async () => {
    const g = window as any; await g.client?.destroy(); g.receiver?.close();
    g.receiverAudio?.pause(); g.receiverAudio?.remove(); await g.ctx?.close();
  }).catch(() => {});
  await browser?.close(); server.closeAllConnections();
  await new Promise<void>(resolve => server.close(() => resolve()));
  fs.rmSync(scratch, { recursive: true, force: true });
}
