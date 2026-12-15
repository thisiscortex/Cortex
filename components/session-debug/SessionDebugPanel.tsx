'use client';

import { useTranslations } from 'next-intl';
import { useEffect, useMemo, useRef, useState } from 'react';
import { X } from 'lucide-react';
import { useSessionDebugFeed, type DebugEntryKind, type DebugEntryView, type DebugTraceState } from './useSessionDebugFeed';
import styles from './session-debug.module.css';

const KIND_LABEL: Record<DebugEntryKind, string> = {
  spawn: 'COMMAND',
  stdin: 'SENT',
  'rpc-out': 'SENT',
  stdout: 'RECEIVED',
  'rpc-in': 'RECEIVED',
  stderr: 'STDERR',
  exit: 'EXIT',
  error: 'ERROR',
};

const IDLE_AFTER_MS = 5000;
/**
 * Requests Cortex sends on its own, not on behalf of the person: a repeated
 * terminal poll, and the next-message suggestion it samples after every turn.
 * They bury the turn's real traffic, so they are grouped and labelled.
 */
const BACKGROUND_REQUESTS: ReadonlyArray<{ method: RegExp; label: string }> = [
  { method: /^\{"method":"thread\/backgroundTerminals\/list"/, label: 'POLL' },
  { method: /^\{"method":"thread\/sample(?:\/cancel)?"/, label: 'SUGGESTION' },
];
const CLAUDE_SUGGESTION_EVENT = /^\{"type":"prompt_suggestion"/;

/** Splits entries into the turn's traffic and Cortex's own background round-trips (request and response share an id). */
function splitBackground(entries: DebugEntryView[]): { traffic: DebugEntryView[]; background: Map<number, string> } {
  const labelById = new Map<string, string>();
  const background = new Map<number, string>();
  for (const e of entries) {
    if (e.kind === 'rpc-out') {
      const hit = BACKGROUND_REQUESTS.find((r) => r.method.test(e.text));
      if (!hit) continue;
      const id = /"id":(\d+)/.exec(e.text)?.[1];
      if (id) labelById.set(id, hit.label);
      background.set(e.seq, hit.label);
    } else if (e.kind === 'rpc-in') {
      const id = /^\{"id":(\d+),"(?:result|error)"/.exec(e.text)?.[1];
      const label = id ? labelById.get(id) : undefined;
      if (label) background.set(e.seq, label);
    } else if (e.kind === 'stdout' && CLAUDE_SUGGESTION_EVENT.test(e.text)) {
      background.set(e.seq, 'SUGGESTION');
    }
  }
  return { traffic: entries.filter((e) => !background.has(e.seq)), background };
}

/** A trace that carries a user prompt: Claude stdin, or a Codex `turn/start` / `turn/steer`. Everything else is a helper client (title, goal, quota). */
function isTurnTrace(trace: DebugTraceState): boolean {
  return trace.entries.some((e) => e.kind === 'stdin' || (e.kind === 'rpc-out' && /"method":"turn\/(start|steer)"/.test(e.text)));
}

/** A held app-server stays `running` after its turn ends, so a quiet one reads as idle rather than receiving. */
function stateLabel(trace: DebugTraceState): string {
  if (trace.state === 'completed') return 'received';
  if (trace.state === 'failed') return 'failed';
  const traffic = splitBackground(trace.entries).traffic;
  const last = traffic[traffic.length - 1];
  return last && Date.now() - last.at > IDLE_AFTER_MS ? 'idle · received' : 'receiving…';
}

function time(at: number): string {
  const d = new Date(at);
  return `${d.toLocaleTimeString([], { hour12: false })}.${String(d.getMilliseconds()).padStart(3, '0')}`;
}

export default function SessionDebugPanel({ sessionId, onClose }: { sessionId?: string; onClose: () => void }) {
  const ui = useTranslations('interfaceLabels');
  const { traces, error } = useSessionDebugFeed(true, sessionId);
  const [selected, setSelected] = useState<string | null>(null);
  const [follow, setFollow] = useState(true);
  const bodyRef = useRef<HTMLDivElement>(null);
  const [showHelpers, setShowHelpers] = useState(false);
  const turnTraces = useMemo(() => traces.filter((t) => isTurnTrace(t) || t.state === 'failed'), [traces]);
  const listed = showHelpers ? traces : turnTraces;
  const trace = useMemo(
    () => traces.find((t) => t.id === selected) ?? turnTraces[0] ?? traces[0],
    [traces, turnTraces, selected],
  );
  const [showBackground, setShowBackground] = useState(false);
  const split = useMemo(() => splitBackground(trace?.entries ?? []), [trace?.entries]);
  const visible = showBackground ? (trace?.entries ?? []) : split.traffic;
  const entryCount = visible.length;

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => { if (event.key === 'Escape') onClose(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  useEffect(() => {
    if (follow && bodyRef.current) bodyRef.current.scrollTop = bodyRef.current.scrollHeight;
  }, [entryCount, follow, trace?.id]);

  const copy = () => {
    if (!trace) return;
    const text = visible.map((e) => `${time(e.at)} ${KIND_LABEL[e.kind]}\n${e.text}`).join('\n\n');
    void navigator.clipboard?.writeText(text);
  };

  return (
    <aside className={styles.panel} role="dialog" aria-label={ui('sessionDebug')}>
      <header className={styles.header}>
        <strong>{ui('sessionDebug')}</strong>
        {trace && <span className={`${styles.state} ${styles[trace.state]}`}>{stateLabel(trace)}</span>}
        <span className={styles.spacer} />
        <button type="button" onClick={copy} disabled={!trace}>{ui('copy')}</button>
        <button type="button" onClick={onClose} aria-label={ui('close')}><X size={15} aria-hidden="true" /></button>
      </header>
      {traces.length > 1 && (
        <div className={styles.traces}>
          {listed.map((t) => (
            <button
              key={t.id}
              type="button"
              className={t.id === trace?.id ? styles.activeTrace : ''}
              onClick={() => setSelected(t.id)}
            >
              {t.provider} · {time(t.startedAt)} · {stateLabel(t)}
            </button>
          ))}
          {traces.length > turnTraces.length && (
            <button type="button" onClick={() => setShowHelpers((v) => !v)}>
              {showHelpers ? ui('hideHelperClients') : ui('valueHelperClients', { value: traces.length - turnTraces.length })}
            </button>
          )}
        </div>
      )}
      {error && <p className={styles.error}>{error}</p>}
      <div
        className={styles.body}
        ref={bodyRef}
        onScroll={(event) => {
          const el = event.currentTarget;
          setFollow(el.scrollHeight - el.scrollTop - el.clientHeight < 40);
        }}
      >
        {!trace && <p className={styles.empty}>No provider traffic recorded yet. Send a message and it appears here.</p>}
        {trace?.dropped ? <p className={styles.empty}>{trace.dropped} older streaming entries were dropped.</p> : null}
        {split.background.size > 0 && (
          <button type="button" className={styles.pollingToggle} onClick={() => setShowBackground((v) => !v)}>
            {showBackground ? ui('hide') : ui('show')} {split.background.size} {ui('helperEntriesHint')}
          </button>
        )}
        {visible.map((entry) => (
          <div key={entry.seq} className={`${styles.entry} ${styles[entry.kind.replace('-', '')]}`}>
            <div className={styles.meta}><span>{KIND_LABEL[entry.kind]}{split.background.has(entry.seq) ? ` · BACKGROUND ${split.background.get(entry.seq)}` : ''}</span><span>{time(entry.at)}</span></div>
            <pre>{entry.text}{entry.truncated ? `\n… (truncated: ${entry.text.length.toLocaleString()} of ${(entry.chars ?? entry.text.length).toLocaleString()} chars shown)` : ''}</pre>
          </div>
        ))}
      </div>
    </aside>
  );
}
