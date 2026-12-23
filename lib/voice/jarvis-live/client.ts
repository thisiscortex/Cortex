// The renderer half of a Jarvis Live call: microphone, screen video and WebRTC.
// Tokens, the tunnel and every computer action stay in electron/jarvis-live/.

type Reply<T> = { ok: true; value: T } | { ok: false; error: string };

export type JarvisLiveEvent = {
  kind: 'tool' | 'approval-needed' | 'error' | 'control-lost' | 'control-restored' | 'control-stopped' | 'stopped' | 'message' | 'close-requested' | 'call-starting';
  name?: string;
  message?: string;
  reason?: string;
  /** A line of the conversation, while it is spoken or typed (`kind: 'message'`). */
  id?: string;
  role?: 'user' | 'assistant';
  text?: string;
  voice?: boolean;
};

/** Jarvis Live needs a ChatGPT account; an API-key login does not have one. */
export type JarvisLiveAccount = { signedIn: true } | { signedIn: false; reason: 'notSignedIn' | 'apiKey' };

type Area = { x: number; y: number; width: number; height: number };
/** The video to send: its size and where each display goes in it. */
export type JarvisLiveVideo = { width: number; height: number; screens: Area[] };

/** The macOS grants a call needs; both true elsewhere. */
export type JarvisLivePermissions = { accessibility: boolean; screen: boolean };

export type JarvisLiveBridge = {
  status(): Promise<Reply<{ enabled: boolean; autoApprove: boolean; inCall: boolean; account: JarvisLiveAccount }>>;
  enable(autoApprove: boolean): Promise<Reply<{ enabled: boolean }>>;
  disable(): Promise<Reply<void>>;
  start(): Promise<Reply<JarvisLiveVideo>>;
  source(index: number): Promise<Reply<void>>;
  permissions(): Promise<Reply<JarvisLivePermissions>>;
  signal(offer: string, locale: string): Promise<Reply<string>>;
  frame(width: number, height: number): Promise<Reply<void>>;
  datachannel(data: string): Promise<Reply<void>>;
  stop(): Promise<Reply<void>>;
  send(text: string): Promise<Reply<{ id: string; text: string }>>;
  conversation(): Promise<Reply<{ id: string; title: string } | null>>;
  onEvent(callback: (event: JarvisLiveEvent) => void): () => void;
};

export type JarvisLiveOptions = {
  bridge: JarvisLiveBridge;
  locale?: string;
  onEvent?: (event: JarvisLiveEvent) => void;
  /** Replaces the microphone, for tests. */
  microphone?: MediaStream;
};

async function unwrap<T>(reply: Promise<Reply<T>>): Promise<T> {
  const result = await reply;
  if (!result.ok) throw new Error(result.error);
  return result.value;
}

/** Loudness of a stream, 0..1, read on demand. */
function meter(stream: MediaStream, context: AudioContext) {
  const analyser = context.createAnalyser();
  analyser.fftSize = 512;
  context.createMediaStreamSource(stream).connect(analyser);
  const samples = new Uint8Array(analyser.fftSize);
  return () => {
    analyser.getByteTimeDomainData(samples);
    let sum = 0;
    for (const value of samples) sum += ((value - 128) / 128) ** 2;
    return Math.min(1, Math.sqrt(sum / samples.length) * 4);
  };
}

export type JarvisLiveCall = { stop(): Promise<void>; levels: { mic(): number; speaker(): number } };

export async function startJarvisLive({ bridge, locale = 'en-US', onEvent, microphone }: JarvisLiveOptions): Promise<JarvisLiveCall> {
  const streams: MediaStream[] = [];
  const speaker = new Audio();
  speaker.autoplay = true;
  const peer = new RTCPeerConnection();
  let unsubscribe: (() => void) | undefined;
  let closed = false;
  let stopDrawing: (() => void) | undefined;
  const audio = new AudioContext();
  let micLevel = () => 0;
  let speakerLevel = () => 0;

  const close = () => {
    if (closed) return;
    closed = true;
    unsubscribe?.();
    stopDrawing?.();
    peer.close();
    streams.forEach((stream) => stream.getTracks().forEach((track) => track.stop()));
    speaker.srcObject = null;
    void audio.close().catch(() => {});
  };
  const stop = async () => {
    close();
    await bridge.stop();
  };

  const capture = async ({ width, height }: { width: number; height: number }) => {
    const screen = await navigator.mediaDevices.getDisplayMedia({
      video: { width: { max: width }, height: { max: height }, frameRate: { max: 3 } },
      audio: false,
    });
    if (closed) {
      screen.getTracks().forEach((track) => track.stop());
      throw new Error('Voice call was stopped.');
    }
    streams.push(screen);
    // The system can end a capture on its own; the window must hear of it, or it goes on showing a live call.
    screen.getVideoTracks()[0].addEventListener('ended', () => {
      if (closed) return;
      void stop();
      onEvent?.({ kind: 'stopped', reason: 'screen-ended' });
    });
    return screen;
  };
  const player = async (stream: MediaStream) => {
    const video = document.createElement('video');
    video.muted = true;
    video.srcObject = stream;
    await video.play();
    return video;
  };

  /** One picture of every display, drawn where each one sits. */
  const compose = async (layout: JarvisLiveVideo) => {
    const canvas = document.createElement('canvas');
    canvas.width = layout.width;
    canvas.height = layout.height;
    const context = canvas.getContext('2d');
    if (!context) throw new Error('The screens could not be drawn.');
    const parts: Array<{ video: HTMLVideoElement; area: Area }> = [];
    for (const [index, area] of layout.screens.entries()) {
      await unwrap(bridge.source(index));
      parts.push({ video: await player(await capture(area)), area });
    }
    const draw = () => parts.forEach(({ video, area }) => context.drawImage(video, area.x, area.y, area.width, area.height));
    draw();
    const timer = setInterval(draw, 333);
    stopDrawing = () => clearInterval(timer);
    const stream = canvas.captureStream(3);
    streams.push(stream);
    return stream;
  };

  const layout = await unwrap(bridge.start());
  try {
    unsubscribe = bridge.onEvent((event) => {
      if (event.kind === 'stopped') close();
      onEvent?.(event);
    });
    const mic = microphone ?? await navigator.mediaDevices.getUserMedia({
      audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
    });
    streams.push(mic);
    micLevel = meter(mic, audio);
    const shared = layout.screens.length > 1 ? await compose(layout) : await capture(layout);

    peer.ontrack = (event) => {
      const remote = event.streams[0] ?? new MediaStream([event.track]);
      speaker.srcObject = remote;
      speakerLevel = meter(remote, audio);
    };
    peer.addTrack(mic.getAudioTracks()[0], mic);
    // Tool coordinates are pixels of the picture the model receives, so a slow
    // link must cost frames, never resolution.
    const [video] = shared.getVideoTracks();
    video.contentHint = 'detail';
    const { sender } = peer.addTransceiver(video, { direction: 'sendonly', streams: [shared] });
    const keepResolution = async () => {
      const parameters = sender.getParameters();
      parameters.degradationPreference = 'maintain-resolution';
      await sender.setParameters(parameters);
    };
    const channel = peer.createDataChannel('oai-events');
    channel.onmessage = (event) => void bridge.datachannel(String(event.data));

    // Tool coordinates refer to the frames actually sent, so report their size.
    const probe = await player(shared);
    const report = () => void bridge.frame(probe.videoWidth, probe.videoHeight);
    probe.onresize = report;
    report();

    await peer.setLocalDescription(await peer.createOffer());
    const answer = await unwrap(bridge.signal(peer.localDescription?.sdp ?? '', locale));
    if (closed) throw new Error('Voice call was stopped.');
    await peer.setRemoteDescription({ type: 'answer', sdp: answer });
    await keepResolution();
  } catch (error) {
    await stop();
    throw error;
  }
  return { stop, levels: { mic: () => (closed ? 0 : micLevel()), speaker: () => (closed ? 0 : speakerLevel()) } };
}
