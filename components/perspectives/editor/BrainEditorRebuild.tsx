'use client';

import { useTranslations } from 'next-intl';
import { useEffect, useState } from 'react';
import type { BrainEditorFileDescriptor } from '@/lib/perspectives/editor';
import type { BrainBuildSnapshot } from '@/lib/perspectives/jobs';
import styles from './brain-editor.module.css';

export function BrainEditorRebuild({ files, disabled, onRebuild }: {
  files: BrainEditorFileDescriptor[]; disabled: boolean;
  onRebuild?: (sourceIds: string[]) => Promise<BrainBuildSnapshot>;
}) {
  const ui = useTranslations('interfaceLabels');
  const sources = files.filter(file => file.kind === 'transcript' && file.sourceId);
  const [open, setOpen] = useState(false);
  const [selected, setSelected] = useState<string[]>([]);
  const [operation, setOperation] = useState<BrainBuildSnapshot | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => { setSelected([]); setOperation(null); setOpen(false); }, [files]);
  const chars = sources.filter(file => selected.includes(file.sourceId!)).reduce((total, file) => total + (file.chars ?? 0), 0);
  async function start() {
    if (!onRebuild) return;
    setBusy(true); setError(null);
    try { setOperation(await onRebuild(selected)); }
    catch (cause) { setError(cause instanceof Error ? cause.message : 'Could not start rebuild.'); }
    finally { setBusy(false); }
  }
  return <section className={styles.rebuild} aria-label={ui('rebuildBrainFromSources')}>
    <button type="button" disabled={disabled || !sources.length || !onRebuild} aria-expanded={open} onClick={() => setOpen(value => !value)}>{ui('rebuildFromSources')}</button>
    {open && <>
      <p>{ui('newBrainHint')}</p>
      <div className={styles.sourceActions}><button type="button" onClick={() => setSelected([])} disabled={busy}>{ui('clearSelection')}</button><span>{selected.length} {ui('sourceLimit')} {chars.toLocaleString()} {ui('characterLimit')}</span></div>
      <div className={styles.sources}>{sources.map(file => <label key={file.id}>
        <input type="checkbox" checked={selected.includes(file.sourceId!)} disabled={busy || (!selected.includes(file.sourceId!) && selected.length >= 20)} onChange={event => setSelected(current => event.target.checked ? [...current, file.sourceId!] : current.filter(id => id !== file.sourceId))} />
        <span>{file.title || file.sourceId || file.name}<small>{file.name} · {(file.chars ?? 0).toLocaleString()} {ui('characters')}</small></span>
      </label>)}</div>
      <button type="button" disabled={disabled || busy || !selected.length || selected.length > 20 || chars > 180000} onClick={() => void start()}>{ui('startRebuild')}</button>
      {!selected.length && <small>{ui('selectSavedSourcesExplicitly')}</small>}
      {chars > 180000 && <p role="alert">{ui('selectAtMost180000SourceCharacters')}</p>}
      {operation && <p role="status">{ui('rebuildQueuedHint')}</p>}
      {error && <p role="alert">{error}</p>}
    </>}
  </section>;
}
