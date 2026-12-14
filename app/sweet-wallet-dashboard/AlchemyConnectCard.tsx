'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import styles from './sweet-wallet-dashboard.module.css';
import card from './AlchemyConnectCard.module.css';

type Phase = 'idle' | 'sign-in' | 'preparing' | 'fallback' | 'ready' | 'error';
interface AlchemyState { connected: boolean; source?: 'auto' | 'existing' | 'manual'; phase: Phase; step?: string; reason?: string; missingNetworks?: string[] }

const ENDPOINT = '/api/appstore/sweet-wallet-dashboard/alchemy';
const SOURCE_LABEL = { auto: 'a new Cortex app', existing: 'your existing app', manual: 'a key you pasted' } as const;

async function call(method: 'GET' | 'POST' | 'DELETE', body?: Record<string, string>): Promise<AlchemyState> {
  const response = await fetch(ENDPOINT, {
    method,
    cache: 'no-store',
    ...(body ? { headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) } : {}),
  });
  const data = await response.json().catch(() => null) as { ok?: boolean; alchemy?: AlchemyState; error?: string } | null;
  if (!response.ok || !data?.ok || !data.alchemy) throw new Error(data?.error || 'Alchemy request failed.');
  return data.alchemy;
}

const NETWORK_LABEL: Record<string, string> = {
  'eth-mainnet': 'Ethereum', 'opt-mainnet': 'Optimism', 'bnb-mainnet': 'BNB Chain', 'polygon-mainnet': 'Polygon',
  'base-mainnet': 'Base', 'arb-mainnet': 'Arbitrum', 'avax-mainnet': 'Avalanche', 'solana-mainnet': 'Solana',
};

interface Progress { percent: number; label: string; hint?: string; waiting?: boolean }

// What the automatic flow is doing, from the stage the desktop app reports.
const STEP_PROGRESS: Record<string, Progress> = {
  'loading-list': { percent: 32, label: 'Opening your Alchemy apps' },
  'loading-app': { percent: 52, label: 'Opening your SW app' },
  'to-app-list': { percent: 30, label: 'Opening your Alchemy apps' },
  'other-app': { percent: 34, label: 'Opening your Alchemy apps' },
  'no-app-yet': { percent: 40, label: 'Looking for your SW app' },
  'opening-create': { percent: 46, label: 'No SW app yet, creating one' },
  'open-app': { percent: 50, label: 'Opening your SW app' },
  'filled-name': { percent: 52, label: 'Creating the SW app: naming it' },
  'name-done': { percent: 56, label: 'Creating the SW app: choosing networks' },
  'selecting-chains': { percent: 62, label: 'Creating the SW app: enabling networks' },
  'chains-done': { percent: 70, label: 'Creating the SW app: almost there' },
  'waiting-chains': { percent: 66, label: 'Creating the SW app: enabling networks' },
  'creating-app': { percent: 76, label: 'Creating the SW app' },
  'waiting-for-app': { percent: 78, label: 'Waiting for Alchemy to finish creating the app' },
  'revealing-key': { percent: 86, label: 'Reading the API key' },
  key: { percent: 94, label: 'Checking the key and your networks' },
};

function progressOf(state: AlchemyState): Progress | null {
  if (state.phase === 'sign-in') return { percent: 12, label: 'Waiting for you to sign in to Alchemy', hint: 'Finish signing in in the Alchemy window. Cortex continues automatically afterwards.', waiting: true };
  if (state.phase === 'preparing') {
    const known = state.step ? STEP_PROGRESS[state.step] : undefined;
    // Before any known step the page may still be redirecting to the sign-in form.
    if (!known) return { percent: 8, label: 'Checking your Alchemy session' };
    return { hint: 'Signed in. This runs in the background; you can close Settings.', ...known };
  }
  if (state.phase === 'fallback') return { percent: 60, label: 'Needs a hand', hint: 'Cortex could not read the key by itself. Copy it from the open Alchemy window, or paste its endpoint URL below.', waiting: true };
  return null;
}

function errorText(state: AlchemyState): string | null {
  return state.phase === 'error' ? `Could not finish connecting${state.reason ? ` (${state.reason})` : ''}. You can try again or paste a key below.` : null;
}

/**
 * Connects the user's own Alchemy account for the managed RPC defaults. The
 * sign-in window and the key live in the desktop app; this card only shows
 * state and offers the paste fallback. The key is never sent back here.
 */
export function AlchemyConnectCard({ onChanged, variant = 'settings', required = false }: {
  onChanged?: () => void;
  /** `banner` sits on the main dashboard; `required` says data already failed to load without a key. */
  variant?: 'settings' | 'banner';
  required?: boolean;
}) {
  const [state, setState] = useState<AlchemyState>({ connected: false, phase: 'idle' });
  const [busy, setBusy] = useState(false);
  const [paste, setPaste] = useState('');
  const [error, setError] = useState<string | null>(null);
  const wasRunning = useRef(false);
  const furthest = useRef(0);

  const refresh = useCallback(async () => {
    try { setState(await call('GET')); } catch { /* keep the last known state */ }
  }, []);

  useEffect(() => { void refresh(); }, [refresh]);

  const running = state.phase === 'sign-in' || state.phase === 'preparing' || state.phase === 'fallback';
  useEffect(() => {
    if (!running) {
      if (wasRunning.current && state.connected) onChanged?.();
      wasRunning.current = false;
      return;
    }
    wasRunning.current = true;
    const timer = setInterval(() => { void refresh(); }, 1500);
    return () => clearInterval(timer);
  }, [running, state.connected, refresh, onChanged]);

  const run = async (action: () => Promise<AlchemyState>) => {
    setBusy(true);
    setError(null);
    try { setState(await action()); } catch (reason) { setError(reason instanceof Error ? reason.message : 'Alchemy request failed.'); } finally { setBusy(false); }
  };

  const pasteKey = () => run(async () => {
    const next = await call('POST', { apiKey: paste });
    setPaste('');
    onChanged?.();
    return next;
  });

  const banner = variant === 'banner';
  const title = state.connected
    ? 'Alchemy is connected'
    : banner
      ? (required ? 'Connect Alchemy to load your data' : 'Connect Alchemy to see your earnings')
      : 'Connect your Alchemy account';
  const description = state.connected
    ? `Blockchain data uses a key from ${SOURCE_LABEL[state.source ?? 'manual']}. The key stays on this computer.`
    : required
      ? 'Balances and transactions cannot load without a blockchain data key, so connecting is required.'
      : 'The dashboard reads on-chain data through Alchemy. Sign in to your free account and Cortex finds or creates a key for you, with no copying.';
  const progress = progressOf(state);
  // The bar only moves forward within one run; a new run starts from the left again.
  if (!progress) furthest.current = 0;
  const percent = progress ? (furthest.current = Math.max(furthest.current, progress.percent)) : 0;
  const failure = errorText(state);

  return (
    <section
      className={`${card.card} ${banner ? card.banner : ''} ${banner && required && !state.connected ? card.required : ''}`}
      role={required && !state.connected ? 'alert' : 'status'}
      aria-label="Alchemy connection"
    >
      <div className={card.head}>
        <div className={card.copy}>
          <span className={card.kicker}>
            Alchemy
            <span className={`${card.pill} ${state.connected ? card.pillOn : ''}`}>{state.connected ? 'Connected' : 'Not connected'}</span>
          </span>
          <h3 className={card.title}>{title}</h3>
          <p className={card.text}>{description}</p>
        </div>
        <div className={card.actions}>
          {state.connected ? (
            <button type="button" className={styles.secondary} disabled={busy} onClick={() => void run(() => call('DELETE'))}>Disconnect</button>
          ) : (
            <>
              {running ? <button type="button" className={styles.secondary} disabled={busy} onClick={() => void run(() => call('POST', { action: 'cancel' }))}>Cancel</button> : null}
              <button type="button" className={styles.primary} disabled={busy || running} onClick={() => void run(() => call('POST', { action: 'start' }))}>
                {running ? 'Connecting…' : 'Connect Alchemy'}
              </button>
            </>
          )}
        </div>
      </div>
      {progress ? (
        <div className={card.progress} role="status" aria-live="polite">
          <div className={card.progressRow}>
            <span className={card.progressLabel}>{progress.label}{progress.waiting ? '' : '…'}</span>
            <span className={card.progressPct}>{percent}%</span>
          </div>
          <div
            className={`${card.bar} ${progress.waiting ? card.barWaiting : ''}`}
            role="progressbar"
            aria-label="Alchemy connection progress"
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={percent}
            aria-valuetext={progress.label}
          >
            <span className={card.barFill} style={{ width: `${percent}%` }} />
          </div>
          {progress.hint ? <p className={card.hint}>{progress.hint}</p> : null}
        </div>
      ) : null}
      {failure ? <p className={card.errorText} role="alert">{failure}</p> : null}
      {state.connected && state.missingNetworks?.length ? (
        <div className={card.warn} role="alert">
          <p className={card.status}>
            Your Alchemy app does not have these networks enabled, so their data will not load:{' '}
            <strong>{state.missingNetworks.map((id) => NETWORK_LABEL[id] ?? id).join(', ')}</strong>.
            Enable them under <em>Networks</em> in your Alchemy app (dashboard.alchemy.com), then check again.
          </p>
          <button type="button" className={styles.secondary} disabled={busy} onClick={() => void run(() => call('POST', { action: 'recheck' }))}>Check again</button>
        </div>
      ) : null}
      {error ? <p className={card.errorText} role="alert">{error}</p> : null}
      {!state.connected ? (
        <div className={card.paste}>
          <label className={card.pasteLabel} htmlFor={`alchemy-key-${variant}`}>Already have a key? Paste it instead</label>
          <div className={card.pasteRow}>
            <input
              id={`alchemy-key-${variant}`}
              className={card.input}
              type="password"
              autoComplete="off"
              spellCheck={false}
              value={paste}
              placeholder="API key or https://…g.alchemy.com/v2/…"
              onChange={(event) => setPaste(event.target.value)}
              onKeyDown={(event) => { if (event.key === 'Enter' && paste.trim() && !busy) void pasteKey(); }}
            />
            <button type="button" className={styles.secondary} disabled={busy || !paste.trim()} onClick={() => void pasteKey()}>Save key</button>
          </div>
        </div>
      ) : null}
    </section>
  );
}
