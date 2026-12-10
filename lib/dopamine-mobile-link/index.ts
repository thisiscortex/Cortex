import { DOPAMINE_MOBILE_LINK_FILE } from '../paths';
import { parsePairingUri, PairingError } from './pairing-payload';
import { postSignal, type ClientOptions, type OutgoingSignal, type PostResult } from './client';
import { clearPairing, readPairing, writePairing, type LastTest, type StoredPairing } from './store';

export { PairingError } from './pairing-payload';
export type { PairingErrorCode } from './pairing-payload';

export const TIMESPANS = ['1m', '7m', '15m', '30m', '45m', '1h', '4h', '9h', '1d'] as const;
export const SIGNAL_TYPES = ['buy', 'sell', 'bigBuy', 'closeBuy', 'closeSell'] as const;

const COIN_PAIR_RE = /^[A-Z0-9]{2,15}USDT?$/;
const STRATEGY_ID_RE = /^[a-z0-9._-]{1,64}$/i;
const MAX_STRATEGY_NAME_LENGTH = 64;
const TEST_STRATEGY_ID = 'w3i-example-btc-trend';
const TEST_STRATEGY_NAME = 'BTC trend strategy';
const TEST_SIGNAL: OutgoingSignal = { coinpair: 'BTCUSD', resolution: '1h', signalType: 'buy' };

export type LinkErrorCode =
  | 'NOT_PAIRED'
  | 'INVALID_SIGNAL'
  | 'UNAUTHORIZED'
  | 'NETWORK'
  | 'TIMEOUT'
  | `HTTP_${number}`;

export class LinkError extends Error {
  constructor(readonly code: LinkErrorCode, message: string) {
    super(message);
    this.name = 'LinkError';
  }
}

// What the UI and API are allowed to see. Never includes the api key.
export interface LinkStatus {
  paired: boolean;
  accountLabel: string | null;
  pairedAt: string | null;
  webhookHost: string | null;
  lastTest: LastTest | null;
}

export interface StrategySignalInput {
  coinpair: string;
  resolution: string;
  signalType: string;
  strategyId: string;
  strategyName?: string;
}

export interface LinkDeps extends ClientOptions {
  filePath?: string;
  now?: () => Date;
}

const toView = (pairing: StoredPairing | null): LinkStatus => ({
  paired: !!pairing,
  accountLabel: pairing?.accountLabel ?? null,
  pairedAt: pairing?.pairedAt ?? null,
  webhookHost: pairing ? new URL(pairing.webhookUrl).hostname : null,
  lastTest: pairing?.lastTest ?? null,
});

function failureMessage(code: Exclude<PostResult, { ok: true }>['code']): string {
  if (code === 'UNAUTHORIZED') return 'QR is invalid or the key was changed. Refresh it on your phone.';
  if (code === 'TIMEOUT') return 'Dopamine did not respond in time. Try again.';
  if (code === 'NETWORK') return 'Could not reach Dopamine. Check your connection.';
  return `Dopamine rejected the signal (${code}).`;
}

export function validateStrategySignal(input: StrategySignalInput): void {
  const problems: string[] = [];
  if (!COIN_PAIR_RE.test(input.coinpair)) problems.push('coinpair');
  if (!(TIMESPANS as readonly string[]).includes(input.resolution)) problems.push('resolution');
  if (!(SIGNAL_TYPES as readonly string[]).includes(input.signalType)) problems.push('signalType');
  if (!STRATEGY_ID_RE.test(input.strategyId)) problems.push('strategyId');
  if (problems.length) throw new LinkError('INVALID_SIGNAL', `Invalid signal field: ${problems.join(', ')}.`);
}

// Parameterised so tests can inject fetch, clock and file path without touching the real state dir.
export function createDopamineMobileLink(deps: LinkDeps = {}) {
  const filePath = deps.filePath ?? DOPAMINE_MOBILE_LINK_FILE;
  const clientOptions: ClientOptions = { fetch: deps.fetch, timeoutMs: deps.timeoutMs, now: deps.now, desktopName: deps.desktopName };
  const nowMs = () => (deps.now?.() ?? new Date()).getTime();

  const getLinkStatus = (): LinkStatus => toView(readPairing(filePath));

  async function sendTestSignal(target: Pick<StoredPairing, 'apiKey' | 'webhookUrl' | 'nonce'>): Promise<PostResult> {
    return postSignal(
      target,
      TEST_SIGNAL,
      { kind: 'test', nonce: target.nonce, strategyId: TEST_STRATEGY_ID, strategyName: TEST_STRATEGY_NAME },
      clientOptions,
    );
  }

  // Nothing is stored until the test signal is accepted, so a wrong key is never kept.
  async function pair(uri: string): Promise<LinkStatus> {
    const payload = parsePairingUri(uri, nowMs());
    const result = await sendTestSignal(payload);
    if (!result.ok) throw new LinkError(result.code, failureMessage(result.code));
    const at = (deps.now?.() ?? new Date()).toISOString();
    const stored: StoredPairing = {
      schemaVersion: 1,
      apiKey: payload.apiKey,
      webhookUrl: payload.webhookUrl,
      nonce: payload.nonce,
      accountLabel: payload.accountLabel,
      pairedAt: at,
      lastTest: { at, ok: true, status: String(result.status) },
    };
    writePairing(stored, filePath);
    return toView(stored);
  }

  async function sendTest(): Promise<LinkStatus> {
    const pairing = readPairing(filePath);
    if (!pairing) throw new LinkError('NOT_PAIRED', 'Pair with the Dopamine mobile app first.');
    const result = await sendTestSignal(pairing);
    const updated: StoredPairing = {
      ...pairing,
      lastTest: {
        at: (deps.now?.() ?? new Date()).toISOString(),
        ok: result.ok,
        status: result.ok ? String(result.status) : result.code,
      },
    };
    writePairing(updated, filePath);
    if (!result.ok) throw new LinkError(result.code, failureMessage(result.code));
    return toView(updated);
  }

  // Live signal from a strategy. The phone still decides whether it may trade.
  async function sendSignal(input: StrategySignalInput): Promise<{ status: number }> {
    const pairing = readPairing(filePath);
    if (!pairing) throw new LinkError('NOT_PAIRED', 'Pair with the Dopamine mobile app first.');
    validateStrategySignal(input);
    const result = await postSignal(
      pairing,
      { coinpair: input.coinpair, resolution: input.resolution, signalType: input.signalType },
      {
        kind: 'live',
        nonce: pairing.nonce,
        strategyId: input.strategyId,
        strategyName: (input.strategyName || input.strategyId).slice(0, MAX_STRATEGY_NAME_LENGTH),
      },
      clientOptions,
    );
    if (!result.ok) throw new LinkError(result.code, failureMessage(result.code));
    return { status: result.status };
  }

  const unpair = (): LinkStatus => {
    clearPairing(filePath);
    return toView(null);
  };

  return { getLinkStatus, pair, sendTest, sendSignal, unpair };
}

const defaultLink = createDopamineMobileLink();
export const getLinkStatus = defaultLink.getLinkStatus;
export const pair = defaultLink.pair;
export const sendTest = defaultLink.sendTest;
export const sendSignal = defaultLink.sendSignal;
export const unpair = defaultLink.unpair;

export const isPairingError = (error: unknown): error is PairingError => error instanceof PairingError;
export const isLinkError = (error: unknown): error is LinkError => error instanceof LinkError;
