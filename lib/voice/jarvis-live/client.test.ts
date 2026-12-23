// @ts-expect-error bun:test is provided by the runner, not by the project types.
import { expect, test } from 'bun:test';
import { startJarvisLive, type JarvisLiveBridge, type JarvisLiveEvent } from './client';

const ok = <T,>(value: T) => Promise.resolve({ ok: true as const, value });

function track(kind: string) {
  return Object.assign(new EventTarget(), { kind, stopped: false, stop() { this.stopped = true; } });
}
function stream(...tracks: ReturnType<typeof track>[]) {
  return { getTracks: () => tracks, getVideoTracks: () => tracks.filter((t) => t.kind === 'video'), getAudioTracks: () => tracks.filter((t) => t.kind === 'audio') };
}

test('a capture that ends on its own stops the call and tells the window', async () => {
  const screen = track('video');
  const microphone = track('audio');
  const fakes = {
    Audio: class { autoplay = false; srcObject = null; },
    AudioContext: class {
      createAnalyser() { return { fftSize: 0, getByteTimeDomainData() {} }; }
      createMediaStreamSource() { return { connect() {} }; }
      close() { return Promise.resolve(); }
    },
    RTCPeerConnection: class {
      localDescription = { sdp: 'offer' };
      addTrack() {}
      addTransceiver() { return { sender: { getParameters: () => ({}), setParameters: async () => {} } }; }
      createDataChannel() { return {}; }
      async createOffer() { return {}; }
      async setLocalDescription() {}
      async setRemoteDescription() {}
      close() {}
    },
    document: { createElement: () => ({ play: async () => {}, videoWidth: 1, videoHeight: 1 }) },
    navigator: { mediaDevices: { getDisplayMedia: async () => stream(screen) } },
  };
  const saved = Object.keys(fakes).map((name) => [name, Object.getOwnPropertyDescriptor(globalThis, name)] as const);
  for (const [name, value] of Object.entries(fakes)) Object.defineProperty(globalThis, name, { value, configurable: true, writable: true });

  try {
    let stops = 0;
    const events: JarvisLiveEvent[] = [];
    const bridge = {
      start: () => ok({ width: 1, height: 1, screens: [{ x: 0, y: 0, width: 1, height: 1 }] }),
      signal: () => ok('answer'),
      frame: () => ok(undefined),
      stop: () => { stops += 1; return ok(undefined); },
      onEvent: () => () => {},
    } as unknown as JarvisLiveBridge;
    await startJarvisLive({ bridge, microphone: stream(microphone) as unknown as MediaStream, onEvent: (event) => events.push(event) });

    screen.dispatchEvent(new Event('ended'));
    screen.dispatchEvent(new Event('ended'));

    expect(stops).toBe(1);
    expect(events).toEqual([{ kind: 'stopped', reason: 'screen-ended' }]);
    expect(microphone.stopped).toBe(true);
  } finally {
    for (const [name, descriptor] of saved) {
      if (descriptor) Object.defineProperty(globalThis, name, descriptor);
      else Reflect.deleteProperty(globalThis, name);
    }
  }
});
