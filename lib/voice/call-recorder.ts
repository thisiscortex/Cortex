/** Mixes both sides of a call into one Opus file, in the renderer. */
export interface CallRecorder {
  stop(): void;
  audio: Promise<Blob | null>;
}

export function startCallRecorder(streams: readonly MediaStream[]): CallRecorder | null {
  try {
    const context = new AudioContext();
    const mix = context.createMediaStreamDestination();
    for (const stream of streams) context.createMediaStreamSource(stream).connect(mix);
    const recorder = new MediaRecorder(mix.stream, { mimeType: 'audio/webm;codecs=opus', audioBitsPerSecond: 32_000 });
    const chunks: Blob[] = [];
    const audio = new Promise<Blob | null>((resolve) => {
      recorder.ondataavailable = (event) => { if (event.data.size) chunks.push(event.data); };
      recorder.onstop = () => {
        void context.close().catch(() => {});
        resolve(chunks.length ? new Blob(chunks, { type: 'audio/webm' }) : null);
      };
    });
    void context.resume().catch(() => {});
    recorder.start(1_000);
    return { audio, stop: () => { if (recorder.state !== 'inactive') recorder.stop(); } };
  } catch {
    return null; // Recording is optional; the call must go on without it.
  }
}
