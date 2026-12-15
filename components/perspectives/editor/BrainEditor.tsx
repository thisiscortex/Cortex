'use client';

import { useTranslations } from 'next-intl';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import type { PerspectiveManifest } from '@/lib/perspectives/types';
import type { BrainBuildSnapshot } from '@/lib/perspectives/jobs';
import { AppOverlay } from '@/components/NativeViewOcclusion';
import { useBrainEditor } from './useBrainEditor';
import { BrainEditorFilePane } from './BrainEditorFilePane';
import { BrainEditorRebuild } from './BrainEditorRebuild';
import styles from './brain-editor.module.css';

export function BrainEditor({ id, onClose, onChanged, renderAvatar, externalBusy = false, externalError, onRebuild }: {
  id: string; onClose: () => void; onChanged: () => Promise<void>;
  renderAvatar: (perspective: PerspectiveManifest) => ReactNode;
  externalBusy?: boolean; externalError?: string | null;
  onRebuild?: (id: string, revision: number, sourceIds: string[]) => Promise<BrainBuildSnapshot>;
}) {
  const ui = useTranslations('interfaceLabels');
  const [renaming, setRenaming] = useState(false);
  const editor = useBrainEditor(id, onChanged, onClose, renaming);
  const dialog = useRef<HTMLDialogElement>(null);
  const header = useRef<HTMLElement>(null);
  const dirtyChoices = useRef<HTMLElement>(null);
  const [name, setName] = useState('');
  useEffect(() => { if (dialog.current && !dialog.current.open) dialog.current.showModal(); }, []);
  useEffect(() => {
    const measure = () => { if (header.current) dialog.current?.style.setProperty('--brain-editor-header-height', `${header.current.getBoundingClientRect().height}px`); };
    measure(); const observer = new ResizeObserver(measure); if (header.current) observer.observe(header.current);
    return () => observer.disconnect();
  }, []);
  useEffect(() => {
    if (!editor.pending) return;
    dirtyChoices.current?.scrollIntoView({ block: 'nearest' });
    dirtyChoices.current?.querySelector<HTMLButtonElement>('button')?.focus({ preventScroll: true });
  }, [editor.pending]);
  const profile = editor.snapshot?.perspective;
  const busy = editor.busy || externalBusy;
  function close() {
    if (renaming) { setRenaming(false); return; }
    editor.close();
  }
  return <AppOverlay><dialog ref={dialog} className={styles.dialog} aria-labelledby="brain-editor-title" onCancel={event => { event.preventDefault(); close(); }}>
    <header ref={header} className={styles.header}>
      <button type="button" disabled={busy} onClick={close}>{ui('backToBrains')}</button>
      <h2 id="brain-editor-title">{profile?.name || ui('brainEditor')}</h2>
      <button type="button" aria-label={ui('closeBrainEditor')} disabled={busy} onClick={close}>×</button>
    </header>
    {profile && <div className={styles.details}>
      <fieldset disabled={busy || editor.dirty || renaming}>{renderAvatar(profile)}</fieldset>
      <span>{profile.builtIn ? ui('defaultReadOnly') : ui('customBrain')} {ui('revision')} {profile.revision}</span>
      {!profile.builtIn && !renaming && <button type="button" disabled={busy || editor.dirty} onClick={() => { setName(profile.name); setRenaming(true); }}>{ui('rename')}</button>}
      <button type="button" disabled={busy || editor.dirty || renaming} onClick={() => void editor.clone()}>{profile.builtIn ? ui('cloneToEdit') : ui('cloneBrain')}</button>
      {renaming && <form onSubmit={event => { event.preventDefault(); void editor.rename(name).then(saved => { if (saved) setRenaming(false); }); }}>
        <label>{ui('brainName')}<input aria-label={ui('brainName')} maxLength={100} value={name} disabled={busy} onChange={event => setName(event.target.value)} /></label>
        <button disabled={busy || !name.trim()} type="submit">{ui('saveName')}</button><button type="button" onClick={() => setRenaming(false)}>{ui('cancelRename')}</button>
      </form>}
      {editor.dirty && <small>{ui('saveBeforeEditHint')}</small>}
    </div>}
    {(editor.error || externalError) && <div className={styles.error} role="alert">{editor.error || externalError}{editor.conflict && <button type="button" disabled={busy} onClick={editor.reload}>{ui('reloadLatestVersion')}</button>}</div>}
    {editor.busy && <div className={styles.empty} role="status">{ui('readingOrSavingBrainFiles')}</div>}
    <div className={styles.body}>
      <nav className={styles.files} aria-label={ui('brainFiles')}>{editor.snapshot?.files.map(file => <button key={file.id} type="button" aria-current={editor.fileId === file.id ? 'page' : undefined} disabled={busy || renaming} onClick={() => editor.openFile(file.id)}><strong>{file.title || file.name}</strong><small>{file.title ? `${file.name} · ` : ''}{file.writable ? ui('editable') : ui('readOnly')} · {file.bytes.toLocaleString()} {ui('bytes')}</small></button>)}</nav>
      <BrainEditorFilePane key={editor.fileId} file={editor.file} text={editor.draft} dirty={editor.dirty} busy={busy || renaming} onChange={editor.setDraft} onSave={editor.save} />
    </div>
    {editor.snapshot?.sourcesEdited && <div className={styles.note} role="status">{ui('transcriptSavedHint')}</div>}
    {profile && !profile.builtIn && <BrainEditorRebuild files={editor.snapshot!.files} disabled={busy || editor.dirty || renaming} onRebuild={onRebuild ? sources => onRebuild(editor.id, profile.revision, sources) : undefined} />}
    {editor.pending && <section ref={dirtyChoices} className={styles.dirtyGuard} aria-label={ui('unsavedBrainFileChanges')} role="alert">
      <strong>{ui('thisFileHasUnsavedChanges')}</strong><span>{ui('saveItDiscardTheChangesOrStayHere')}</span>
      <div><button type="button" disabled={busy} onClick={() => void editor.resolvePending('save')}>{ui('saveFileAndContinue')}</button><button type="button" disabled={busy} onClick={() => void editor.resolvePending('discard')}>{ui('discardChanges')}</button><button type="button" disabled={busy} onClick={() => void editor.resolvePending('stay')}>{ui('stay')}</button></div>
    </section>}
  </dialog></AppOverlay>;
}
