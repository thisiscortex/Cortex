import os from 'node:os';

export const W3I_SIGNAL_VERSION = 1;
const DEFAULT_TIMEOUT_MS = 10_000;
const MAX_NAME_LENGTH = 64;

export type SignalKind = 'test' | 'live';

export interface OutgoingSignal {
  coinpair: string;
  resolution: string;
  signalType: string;
}

export interface SignalMeta {
  kind: SignalKind;
  nonce: string;
  strategyId: string;
  strategyName: string;
}

export interface WebhookTarget {
  apiKey: string;
  webhookUrl: string;
}

export type PostResult =
  | { ok: true; status: number }
  | { ok: false; code: 'UNAUTHORIZED' | 'NETWORK' | 'TIMEOUT' | `HTTP_${number}`; status?: number };

export interface ClientOptions {
  fetch?: typeof fetch;
  timeoutMs?: number;
  now?: () => Date;
  desktopName?: string;
}

export function getDesktopName(): string {
  return (os.hostname() || 'Desktop').slice(0, MAX_NAME_LENGTH);
}

// POST one signal to the community signal webhook. The api key is only ever put in the request
// body; it is never logged (callers log host, status and kind only).
export async function postSignal(
  target: WebhookTarget,
  signal: OutgoingSignal,
  meta: SignalMeta,
  options: ClientOptions = {},
): Promise<PostResult> {
  const doFetch = options.fetch ?? fetch;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), options.timeoutMs ?? DEFAULT_TIMEOUT_MS);
  try {
    const response = await doFetch(target.webhookUrl, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      redirect: 'error',
      signal: controller.signal,
      body: JSON.stringify({
        coinpair: signal.coinpair,
        resolution: signal.resolution,
        signalType: signal.signalType,
        apiKey: target.apiKey,
        raw: {
          w3i: {
            v: W3I_SIGNAL_VERSION,
            kind: meta.kind,
            nonce: meta.nonce,
            strategyId: meta.strategyId,
            strategyName: meta.strategyName,
            desktopName: options.desktopName ?? getDesktopName(),
            sentAt: (options.now?.() ?? new Date()).toISOString(),
          },
        },
      }),
    });
    if (response.ok) return { ok: true, status: response.status };
    if (response.status === 401) return { ok: false, code: 'UNAUTHORIZED', status: 401 };
    return { ok: false, code: `HTTP_${response.status}`, status: response.status };
  } catch (error) {
    const aborted = error instanceof Error && error.name === 'AbortError';
    return { ok: false, code: aborted ? 'TIMEOUT' : 'NETWORK' };
  } finally {
    clearTimeout(timer);
  }
}
