'use client';

import { useState } from 'react';
import MarkdownMessage from '@/components/markdown/MarkdownMessage';
import { MarkdownPathContext, MarkdownProjectPathContext } from '@/components/markdown/MarkdownPathContext';
import type { BrainEditorFileDescriptor } from '@/lib/perspectives/editor';
import styles from './brain-editor.module.css';

export function BrainEditorFilePane({ file, text, busy, dirty, onChange, onSave }: {
  file: BrainEditorFileDescriptor | null; text: string; busy: boolean; dirty: boolean;
  onChange: (text: string) => void; onSave: () => Promise<boolean>;
}) {
  const [preview, setPreview] = useState(false);
  const markdown = file?.kind === 'markdown';
  const bytes = new TextEncoder().encode(text).byteLength;
  const maximum = file?.kind === 'transcript' ? 128 * 1024 : 32 * 1024;
  const oversized = !!file?.writable && bytes > maximum;
  if (!file) return <div className={styles.empty}>Choose a Brain file.</div>;
  return <section className={styles.filePane} aria-label="Brain file contents">
    <div className={styles.fileToolbar}><strong>{file.name}</strong><span>{file.writable ? dirty ? 'Unsaved changes' : 'Saved' : 'Read only'}</span>
      {markdown && <button type="button" aria-pressed={preview} onClick={() => setPreview(value => !value)}>{preview ? 'Show source' : 'Preview Markdown'}</button>}
      {file.writable && <button type="button" disabled={busy || !dirty || oversized} onClick={() => void onSave()}>Save file</button>}
    </div>
    {file.writable && <small className={styles.byteCount} role={oversized ? 'alert' : undefined}>{bytes.toLocaleString()} / {maximum.toLocaleString()} bytes{oversized ? ' · File is too large to save.' : ''}</small>}
    {markdown && preview ? <div className={styles.preview} aria-label="Markdown preview"><MarkdownProjectPathContext.Provider value={undefined}><MarkdownPathContext.Provider value={undefined}><MarkdownMessage text={text} variant="user" /></MarkdownPathContext.Provider></MarkdownProjectPathContext.Provider></div>
      : <textarea aria-label={`Contents of ${file.name}`} spellCheck={false} aria-invalid={oversized || undefined} value={text} readOnly={!file.writable} disabled={busy} onChange={event => onChange(event.target.value)} />}
  </section>;
}
