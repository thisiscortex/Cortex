'use client';

import { useTranslations } from 'next-intl';
import { useState } from 'react';
import MarkdownMessage from '@/components/markdown/MarkdownMessage';
import { MarkdownPathContext, MarkdownProjectPathContext } from '@/components/markdown/MarkdownPathContext';
import type { BrainEditorFileDescriptor } from '@/lib/perspectives/editor';
import styles from './brain-editor.module.css';

export function BrainEditorFilePane({ file, text, busy, dirty, onChange, onSave }: {
  file: BrainEditorFileDescriptor | null; text: string; busy: boolean; dirty: boolean;
  onChange: (text: string) => void; onSave: () => Promise<boolean>;
}) {
  const ui = useTranslations('interfaceLabels');
  const [preview, setPreview] = useState(false);
  const markdown = file?.kind === 'markdown';
  const bytes = new TextEncoder().encode(text).byteLength;
  const maximum = file?.kind === 'transcript' ? 128 * 1024 : 32 * 1024;
  const oversized = !!file?.writable && bytes > maximum;
  if (!file) return <div className={styles.empty}>{ui('chooseABrainFile')}</div>;
  return <section className={styles.filePane} aria-label={ui('brainFileContents')}>
    <div className={styles.fileToolbar}><strong>{file.name}</strong><span>{file.writable ? dirty ? ui('unsavedChanges') : ui('saved') : ui('readOnly')}</span>
      {markdown && <button type="button" aria-pressed={preview} onClick={() => setPreview(value => !value)}>{preview ? ui('showSource') : ui('previewMarkdown')}</button>}
      {file.writable && <button type="button" disabled={busy || !dirty || oversized} onClick={() => void onSave()}>{ui('saveFile')}</button>}
    </div>
    {file.writable && <small className={styles.byteCount} role={oversized ? 'alert' : undefined}>{bytes.toLocaleString()} / {maximum.toLocaleString()} {ui('bytes')}{oversized ? ui('fileIsTooLargeToSave') : ''}</small>}
    {markdown && preview ? <div className={styles.preview} aria-label={ui('markdownPreview')}><MarkdownProjectPathContext.Provider value={undefined}><MarkdownPathContext.Provider value={undefined}><MarkdownMessage text={text} variant="user" /></MarkdownPathContext.Provider></MarkdownProjectPathContext.Provider></div>
      : <textarea aria-label={ui('contentsOfValue', { value: file.name })} spellCheck={false} aria-invalid={oversized || undefined} value={text} readOnly={!file.writable} disabled={busy} onChange={event => onChange(event.target.value)} />}
  </section>;
}
