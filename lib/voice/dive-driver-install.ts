type DriverOperation = {
  phase?: unknown;
  terminal?: unknown;
};

type DriverStatus = {
  doctor?: { installed?: unknown; ok?: unknown };
  operation?: DriverOperation;
};

export type DiveDriverInstallResult = 'ready' | 'failed' | 'timeout';

type FetchDriver = (input: string, init?: RequestInit) => Promise<Response>;

const DEFAULT_TIMEOUT_MS = 15 * 60_000;
const DEFAULT_POLL_INTERVAL_MS = 250;

function wait(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function driverReady(payload: DriverStatus): boolean {
  return payload.doctor?.installed === true && payload.doctor?.ok === true;
}

/**
 * Starts the shared CUA driver installer and waits for the exact operation to
 * become usable. A concurrent install is not an error: the caller joins the
 * existing operation instead of forcing the user to click Dive again.
 */
export async function installDiveDriverAndWait(options: {
  fetchImpl?: FetchDriver;
  sleep?: (ms: number) => Promise<void>;
  timeoutMs?: number;
  pollIntervalMs?: number;
} = {}): Promise<DiveDriverInstallResult> {
  const fetchImpl = options.fetchImpl ?? fetch;
  const sleep = options.sleep ?? wait;
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const pollIntervalMs = Math.max(1, options.pollIntervalMs ?? DEFAULT_POLL_INTERVAL_MS);

  try {
    const started = await fetchImpl('/api/computer-use/driver', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ action: 'install' }),
    });
    if (!started.ok && started.status !== 409) return 'failed';
  } catch {
    return 'failed';
  }

  const attempts = Math.max(1, Math.ceil(timeoutMs / pollIntervalMs));
  for (let attempt = 0; attempt < attempts; attempt += 1) {
    let response: Response;
    try {
      response = await fetchImpl('/api/computer-use/driver', { cache: 'no-store' });
    } catch {
      return 'failed';
    }
    if (!response.ok) return 'failed';

    const payload = await response.json().catch(() => null) as DriverStatus | null;
    if (!payload || typeof payload !== 'object') return 'failed';
    const operation = payload.operation;
    if (operation?.terminal === true) {
      return operation.phase === 'complete' && driverReady(payload) ? 'ready' : 'failed';
    }
    if (!operation && driverReady(payload)) return 'ready';
    if (attempt + 1 < attempts) await sleep(pollIntervalMs);
  }
  return 'timeout';
}
