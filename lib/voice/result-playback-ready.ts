import { randomUUID } from 'node:crypto';

/** A bounded, call-local barrier between the HTTP control stream and RTP audio.
 * Never carries result text and never retries provider work. */
export class ResultPlaybackReady {
  private readonly pending = new Map<string, (ready: boolean) => void>();

  constructor(private readonly signal: AbortSignal, private readonly timeoutMs = 5_000) {}

  wait(publish: (token: string) => void): Promise<boolean> {
    if (this.signal.aborted || this.pending.size >= 32) return Promise.resolve(false);
    const token = randomUUID();
    return new Promise<boolean>((resolve) => {
      const finish = (ready: boolean) => {
        if (!this.pending.delete(token)) return;
        clearTimeout(timer);
        this.signal.removeEventListener('abort', abort);
        resolve(ready);
      };
      const abort = () => finish(false);
      const timer = setTimeout(abort, this.timeoutMs);
      timer.unref?.();
      this.pending.set(token, finish);
      this.signal.addEventListener('abort', abort, { once: true });
      try { publish(token); } catch { finish(false); }
    });
  }

  acknowledge(token: string): boolean {
    const finish = this.pending.get(token);
    if (!finish) return false;
    finish(true);
    return true;
  }
}
