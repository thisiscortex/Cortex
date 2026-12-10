import { useEffect, useMemo } from 'react';

const HEARTBEAT_MS = 60_000;

class LocalTtsLease {
  private id: string | null = null;
  private heartbeat: ReturnType<typeof setInterval> | null = null;

  get currentId(): string | null { return this.id; }

  begin(): void {
    this.release();
    this.id = crypto.randomUUID();
  }

  activate(id: string | null): void {
    if (!id || this.id !== id || this.heartbeat) return;
    this.heartbeat = setInterval(() => {
      if (this.id === id) this.send('keepalive', id);
    }, HEARTBEAT_MS);
  }

  release(): void {
    if (this.heartbeat) clearInterval(this.heartbeat);
    this.heartbeat = null;
    const id = this.id;
    this.id = null;
    if (id) this.send('release', id);
  }

  private send(action: 'keepalive' | 'release', leaseId: string): void {
    void fetch('/api/voice/tts/lease', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action, leaseId }),
      keepalive: true,
    }).catch(() => { /* The server expires abandoned leases. */ });
  }
}

export function useLocalTtsLease(): LocalTtsLease {
  const lease = useMemo(() => new LocalTtsLease(), []);
  useEffect(() => () => lease.release(), [lease]);
  return lease;
}
