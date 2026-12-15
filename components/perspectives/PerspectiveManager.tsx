'use client';

import { useTranslations } from 'next-intl';
import { useEffect, useMemo, useRef, useState, type ChangeEvent, type DragEvent, type KeyboardEvent, type MouseEvent } from 'react';
import { Check, Copy, Eye, FilePenLine, FileImage, FileText, GripVertical, Layers3, List as ListIcon, LoaderCircle, Pin, PinOff, PlayCircle, Trash2, X } from 'lucide-react';
import { PERSPECTIVE_CATEGORIES, type PerspectiveCategoryId, type PerspectiveManifest, type PerspectiveSummary, type YoutubeChannelScan, type YoutubeSourceResolution } from '@/lib/perspectives/types';
import { pinnedPerspectives, type PerspectiveLibraryView } from './preferences';
import type { BrainBuildSnapshot } from '@/lib/perspectives/jobs';
import { PerspectiveMark } from './PerspectiveMark';
import { AppOverlay } from '../NativeViewOcclusion';
import styles from './perspectives.module.css';
import { useYoutubeSource } from './useYoutubeSource';
import { YoutubeSourcePane } from './YoutubeSourcePane';
import { BrainEditor } from './editor/BrainEditor';
import { BrainBuildProgress } from './BrainBuildProgress';
import { BrainProgressBar } from './BrainProgressBar';

const MIN_MANUAL_TRANSCRIPT_CHARS = 200;
const NO_BUILD_OPERATIONS: BrainBuildSnapshot[] = [];

async function mediaDurationMs(file: File): Promise<number> {
  if (!file.type.startsWith('audio/') && !file.type.startsWith('video/')) return 0;
  const url = URL.createObjectURL(file);
  try {
    return await new Promise<number>((resolve, reject) => {
      const media = document.createElement(file.type.startsWith('video/') ? 'video' : 'audio');
      media.preload = 'metadata';
      media.onloadedmetadata = () => resolve(Number.isFinite(media.duration) ? Math.round(media.duration * 1000) : 0);
      media.onerror = () => reject(new Error('This media file could not be read.'));
      media.src = url;
    });
  } finally {
    URL.revokeObjectURL(url);
  }
}

async function transcriptFile(file: File): Promise<string> {
  if (/\.(?:txt|md|srt|vtt)$/i.test(file.name) || file.type.startsWith('text/')) return (await file.text()).trim();
  const form = new FormData();
  form.append('file', file);
  form.append('duration_ms', String(await mediaDurationMs(file)));
  let response = await fetch('/api/codex/transcribe', { method: 'POST', body: form });
  if (!response.ok) response = await fetch('/api/local/transcribe', { method: 'POST', body: form });
  const body = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(body.error || 'Could not transcribe this file.');
  return typeof body.text === 'string' ? body.text.trim() : '';
}

export function PerspectiveManager({
  active,
  libraryView,
  perspectives,
  pinnedIds,
  saving,
  loading = false,
  buildOperations: allBuildOperations,
  buildPending = false,
  buildStatusError = null,
  onCancelBuild,
  stateError,
  onBuild,
  onClose,
  onDelete,
  onScanYoutube,
  onResolveYoutube,
  onSelect,
  onReorderPinned,
  onTogglePin,
  onUpdateAvatar,
  onViewChange,
  onEditorChanged,
  onEditorRebuild,
}: {
  active: PerspectiveManifest | null;
  libraryView: PerspectiveLibraryView;
  perspectives: PerspectiveSummary[];
  pinnedIds: string[];
  saving: boolean;
  loading?: boolean;
  buildOperations?: BrainBuildSnapshot[];
  buildPending?: boolean;
  buildStatusError?: string | null;
  onCancelBuild?: (jobId: string) => Promise<void>;
  stateError: string | null;
  onBuild: (body: Record<string, unknown>) => Promise<BrainBuildSnapshot>;
  onClose: () => void;
  onDelete: (id: string) => Promise<void>;
  onScanYoutube: (url: string, signal?: AbortSignal) => Promise<YoutubeChannelScan>;
  onResolveYoutube?: (url: string, signal?: AbortSignal) => Promise<YoutubeSourceResolution>;
  onSelect: (perspective: PerspectiveSummary | null) => Promise<void>;
  onReorderPinned: (sourceId: string, targetId: string) => void;
  onTogglePin: (id: string) => Promise<void>;
  onUpdateAvatar: (id: string, file: File) => Promise<void>;
  onViewChange: (value: PerspectiveLibraryView) => void;
  onEditorChanged?: () => Promise<void>;
  onEditorRebuild?: (id: string, revision: number, sourceIds: string[]) => Promise<BrainBuildSnapshot>;
}) {
  const ui = useTranslations('interfaceLabels');
  const [editorTarget, setEditorTarget] = useState<PerspectiveSummary | null>(null);
  const [dismissedBuildIds, setDismissedBuildIds] = useState<ReadonlySet<string>>(() => new Set());
  const buildOperations = useMemo(() => (allBuildOperations ?? NO_BUILD_OPERATIONS).filter(operation => !dismissedBuildIds.has(operation.jobId)), [allBuildOperations, dismissedBuildIds]);
  const dialogRef = useRef<HTMLDialogElement>(null);
  const [mode, setMode] = useState<'youtube' | 'manual'>('youtube');
  const [name, setName] = useState('');
  const [category, setCategory] = useState<PerspectiveCategoryId | ''>('');
  const [manualTranscript, setManualTranscript] = useState('');
  const [working, setWorking] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [query, setQuery] = useState('');
  const [draggedId, setDraggedId] = useState<string | null>(null);
  const [rowTooltip, setRowTooltip] = useState<{ id: string; name: string; detail: string; left: number; top: number; above: boolean } | null>(null);
  const tooltipTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const manualTranscriptChars = manualTranscript.trim().length;
  const manualTranscriptRemaining = Math.max(0, MIN_MANUAL_TRANSCRIPT_CHARS - manualTranscriptChars);
  const manualTranscriptIncomplete = manualTranscriptChars > 0 && manualTranscriptChars < MIN_MANUAL_TRANSCRIPT_CHARS;
  const youtube = useYoutubeSource({ active: mode === 'youtube', category, onScan: onScanYoutube, onResolve: onResolveYoutube, onSuggestName: value => setName(current => current || value), onResetCategory: () => setCategory('') });
  const canBuild = mode === 'youtube'
    ? youtube.canBuild
    : manualTranscriptChars >= MIN_MANUAL_TRANSCRIPT_CHARS && !!category;

  useEffect(() => {
    const dialog = dialogRef.current;
    if (dialog && !dialog.open) dialog.showModal();
    return () => { if (tooltipTimer.current) clearTimeout(tooltipTimer.current); };
  }, [editorTarget]);

  const pinned = useMemo(() => pinnedPerspectives(perspectives, pinnedIds), [perspectives, pinnedIds]);
  const pinnedSet = useMemo(() => new Set(pinnedIds), [pinnedIds]);
  const available = useMemo(() => [...perspectives].filter((perspective) => !pinnedSet.has(perspective.id)).sort((a, b) => {
    if (!!a.builtIn !== !!b.builtIn) return a.builtIn ? 1 : -1;
    return a.builtIn ? a.name.localeCompare(b.name) : Date.parse(b.updatedAt) - Date.parse(a.updatedAt);
  }), [perspectives, pinnedSet]);
  const categoryLabels = (perspective: PerspectiveSummary) => perspective.categories.map((id) => PERSPECTIVE_CATEGORIES.find((categoryOption) => categoryOption.id === id)?.label || id);
  const matches = (perspective: PerspectiveSummary) => !query.trim() || `${perspective.name} ${perspective.summary} ${categoryLabels(perspective).join(' ')} ${perspective.domains.join(' ')}`.toLocaleLowerCase().includes(query.trim().toLocaleLowerCase());
  const visiblePinned = pinned.filter(matches);
  const visibleAvailable = available.filter(matches);
  const perspectiveDetail = (perspective: PerspectiveSummary) => `${categoryLabels(perspective).join(' · ') || 'Uncategorized'} · ${perspective.builtIn ? 'Default · ' : ''}${perspective.sourceCount} sources · ${perspective.domains.join(' · ') || 'Flexible reasoning'}`;
  const categoryGroups = PERSPECTIVE_CATEGORIES.flatMap((categoryOption) => {
    const items = visibleAvailable.filter((perspective) => perspective.categories.includes(categoryOption.id));
    return items.length ? [{ id: categoryOption.id, label: categoryOption.label, items }] : [];
  });
  const uncategorized = visibleAvailable.filter((perspective) => perspective.categories.length === 0);

  const hideRowTooltip = () => {
    if (tooltipTimer.current) clearTimeout(tooltipTimer.current);
    tooltipTimer.current = null;
    setRowTooltip(null);
  };

  const showRowTooltip = (element: HTMLElement, perspective: PerspectiveSummary) => {
    hideRowTooltip();
    tooltipTimer.current = setTimeout(() => {
      const dialog = dialogRef.current;
      if (!dialog) return;
      const dialogRect = dialog.getBoundingClientRect();
      const rect = element.getBoundingClientRect();
      const width = Math.min(360, dialogRect.width - 24);
      const left = Math.max(12, Math.min(rect.left - dialogRect.left, dialogRect.width - width - 12));
      const above = rect.bottom + 96 > dialogRect.bottom;
      setRowTooltip({
        id: perspective.id,
        name: perspective.name,
        detail: perspectiveDetail(perspective),
        left,
        top: (above ? rect.top : rect.bottom) - dialogRect.top + (above ? -6 : 6),
        above,
      });
    }, 500);
  };

  const rowCopy = (perspective: PerspectiveSummary) => (
    <span className={styles.savedCopy}>
      <strong>{perspective.name}</strong>
      <small>{perspectiveDetail(perspective)}</small>
    </span>
  );

  const dragStart = (event: DragEvent<HTMLElement>, id: string) => {
    if (saving) { event.preventDefault(); return; }
    setDraggedId(id);
    event.dataTransfer.effectAllowed = 'move';
    event.dataTransfer.setData('text/plain', id);
    const row = event.currentTarget.parentElement;
    if (row) {
      const preview = row.cloneNode(true) as HTMLElement;
      preview.classList.add(styles.dragPreview);
      preview.setAttribute('aria-hidden', 'true');
      preview.style.width = `${row.getBoundingClientRect().width}px`;
      document.body.appendChild(preview);
      event.dataTransfer.setDragImage(preview, 20, row.getBoundingClientRect().height / 2);
      requestAnimationFrame(() => preview.remove());
    }
  };

  const closeFromBackdrop = (event: MouseEvent<HTMLDialogElement>) => {
    if (event.target !== event.currentTarget) return;
    const rect = event.currentTarget.getBoundingClientRect();
    if (event.clientX < rect.left || event.clientX > rect.right || event.clientY < rect.top || event.clientY > rect.bottom) onClose();
  };

  const drop = (event: DragEvent<HTMLDivElement>, targetId: string) => {
    event.preventDefault();
    if (saving) return;
    const sourceId = event.dataTransfer.getData('text/plain') || draggedId;
    if (sourceId) onReorderPinned(sourceId, targetId);
    setDraggedId(null);
  };

  const moveWithKeyboard = (event: KeyboardEvent<HTMLButtonElement>, id: string) => {
    if (saving) return;
    if (event.key !== 'ArrowUp' && event.key !== 'ArrowDown') return;
    event.preventDefault();
    const index = pinnedIds.indexOf(id);
    const target = pinnedIds[index + (event.key === 'ArrowUp' ? -1 : 1)];
    if (target) onReorderPinned(id, target);
  };

  const changeAvatar = async (event: ChangeEvent<HTMLInputElement>, perspective: PerspectiveSummary) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;
    setError(null);
    if (!['image/jpeg', 'image/png', 'image/webp'].includes(file.type)) {
      setError('Choose a JPEG, PNG, or WebP image.');
      return;
    }
    if (file.size > 1024 * 1024) {
      setError('Avatar images must be 1 MB or smaller.');
      return;
    }
    setWorking(true);
    try {
      await onUpdateAvatar(perspective.id, file);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not update this avatar.');
    } finally {
      setWorking(false);
    }
  };

  const avatarControl = (perspective: PerspectiveSummary) => (
    <label className={styles.avatarEditButton} title={ui('changeAvatarForValue', { value: perspective.name })} aria-label={ui('changeAvatarForValue', { value: perspective.name })}>
      <PerspectiveMark perspective={perspective} />
      <span className={styles.avatarEditIcon} aria-hidden="true"><FileImage size={8} /></span>
      <input type="file" accept="image/jpeg,image/png,image/webp" onChange={(event) => void changeAvatar(event, perspective)} disabled={saving || working} />
    </label>
  );

  const categoryField = (
    <label className={styles.field}>
      <span>{ui('category')}</span>
      <select value={category} onChange={(event) => { setCategory(event.target.value as PerspectiveCategoryId); youtube.revokeConfirmation(); }}>
        <option value="">{ui('chooseACategory')}</option>
        {PERSPECTIVE_CATEGORIES.map((categoryOption) => <option key={categoryOption.id} value={categoryOption.id}>{categoryOption.label}</option>)}
      </select>
    </label>
  );
  const selectedCategoryLabel = PERSPECTIVE_CATEGORIES.find((categoryOption) => categoryOption.id === category)?.label || '';

  const editorActions = (perspective: PerspectiveSummary) => <>
    <button type="button" className={styles.editorButton} aria-label={ui('valueForOther', { value: perspective.builtIn ? ui('viewFiles') : ui('openEditor'), other: perspective.name })} title={ui('valueForOther', { value: perspective.builtIn ? ui('viewFiles') : ui('openEditor'), other: perspective.name })} disabled={saving || working} onClick={() => setEditorTarget(perspective)}>{perspective.builtIn ? <Eye size={14} aria-hidden="true" /> : <FilePenLine size={14} aria-hidden="true" />}</button>
    <button type="button" className={styles.editorButton} aria-label={ui('cloneValueToEdit', { value: perspective.name })} title={ui('cloneValueToEdit', { value: perspective.name })} disabled={saving || working} onClick={() => void cloneForEdit(perspective)}><Copy size={14} aria-hidden="true" /></button>
  </>;
  async function cloneForEdit(perspective: PerspectiveSummary) {
    setWorking(true); setError(null);
    try {
      const response = await fetch(`/api/perspectives/${encodeURIComponent(perspective.id)}/editor`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'x-cortex-perspective': '1' }, body: JSON.stringify({ action: 'clone', revision: perspective.revision }) });
      const body = await response.json().catch(() => ({}));
      if (!response.ok || !body.perspective) throw new Error(body.error || 'Could not clone this Brain.');
      setEditorTarget(body.perspective); await onEditorChanged?.();
    } catch (cause) { setError(cause instanceof Error ? cause.message : 'Could not clone this Brain.'); }
    finally { setWorking(false); }
  }

  const availableRow = (perspective: PerspectiveSummary, key = perspective.id) => (
    <div className={`${styles.savedRow} ${active?.id === perspective.id ? styles.selectedRow : ''}`} key={key}>
      {avatarControl(perspective)}
      <button type="button" className={styles.savedSelect} onClick={() => void onSelect(perspective)} disabled={saving} aria-describedby={rowTooltip?.id === perspective.id ? 'perspective-row-tooltip' : undefined} onPointerEnter={(event) => showRowTooltip(event.currentTarget, perspective)} onPointerLeave={hideRowTooltip} onFocus={(event) => showRowTooltip(event.currentTarget, perspective)} onBlur={hideRowTooltip}>
        {rowCopy(perspective)}
        {active?.id === perspective.id && <Check size={15} />}
      </button>
      <span className={styles.rowActions}>
        {editorActions(perspective)}
        <button type="button" className={styles.pinButton} aria-label={ui('pinValueToChat', { value: perspective.name })} aria-pressed="false" onClick={() => void onTogglePin(perspective.id)} disabled={saving}><Pin size={14} /></button>
        {!perspective.builtIn && <button type="button" className={styles.deleteButton} aria-label={ui('deleteValue', { value: perspective.name })} onClick={() => { if (window.confirm(ui('deleteConfirmation', { value: perspective.name }))) void onDelete(perspective.id); }} disabled={saving}><Trash2 size={14} /></button>}
      </span>
    </div>
  );

  const readFile = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    if (!file) return;
    setWorking(true);
    setError(null);
    try {
      const transcript = await transcriptFile(file);
      if (transcript.length < 200) throw new Error('This source does not contain enough transcript text.');
      setManualTranscript(transcript);
      setName((current) => current || file.name.replace(/\.[^.]+$/, ''));
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not read this source.');
    } finally {
      setWorking(false);
      event.target.value = '';
    }
  };

  const build = async () => {
    setSubmitting(true);
    setWorking(true);
    setError(null);
    try {
      if (mode === 'youtube') {
        if (!youtube.canBuild || !youtube.buildInput) throw new Error('Confirm the selected sources and category before building.');
        const input = youtube.buildInput;
        await onBuild(input.kind === 'youtube'
          ? { kind: input.kind, name, categories: [category], channelUrl: input.channelUrl, videoIds: input.videoIds }
          : { kind: input.kind, name, categories: [category], videoUrl: input.videoUrl, videoIds: input.videoIds });
      } else {
        await onBuild({ kind: 'manual', name, categories: [category], sources: [{ title: name || ui('manualSource'), transcript: manualTranscript }] });
      }
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not build this Brain.');
    } finally {
      setSubmitting(false);
      setWorking(false);
    }
  };

  if (editorTarget) return <BrainEditor id={editorTarget.id} onClose={() => setEditorTarget(null)}
    onChanged={onEditorChanged || (async () => {})} onRebuild={onEditorRebuild}
    externalBusy={working || saving} externalError={error || stateError}
    renderAvatar={profile => avatarControl({ ...profile, ...(() => {
      const latest = perspectives.find(item => item.id === profile.id);
      return latest ? { avatarFile: latest.avatarFile, avatarVersion: latest.avatarVersion } : {};
    })() })} />;

  return (
    <AppOverlay>
    <dialog ref={dialogRef} className={styles.dialog} aria-labelledby="perspective-manager-title" onCancel={(event) => { event.preventDefault(); onClose(); }} onMouseDown={closeFromBackdrop}>
      <div className={styles.dialogHeader}>
        <div><h2 id="perspective-manager-title">Brains</h2><p>{ui('teachTheAgentHowSomeoneApproachesProblems')}</p></div>
        <button className={styles.iconButton} type="button" onClick={onClose} aria-label={ui('closeBrains')}><X size={17} /></button>
      </div>
      <div className={styles.dialogBody} onScroll={hideRowTooltip}>
        <section className={styles.savedSection} onScroll={hideRowTooltip}>
          <h3>{ui('pinnedInChat')}</h3>
          {loading && <div className={styles.empty} role="status" aria-live="polite">{ui('loadingBrainsAndSessionState')}</div>}
          <button className={`${styles.savedRow} ${!active ? styles.selectedRow : ''}`} type="button" onClick={() => void onSelect(null)} disabled={saving}>
            <span className={styles.monogram}>C</span><span className={styles.savedCopy}><strong>{ui('normal')}</strong><small> {ui('standardAgentReasoning')}</small></span>{!active && <Check size={15} />}
          </button>
          {visiblePinned.map((perspective) => (
            <div
              className={`${styles.savedRow} ${active?.id === perspective.id ? styles.selectedRow : ''} ${draggedId === perspective.id ? styles.draggingRow : ''}`}
              key={perspective.id}
              onDragOver={(event) => event.preventDefault()}
              onDrop={(event) => drop(event, perspective.id)}
            >
              <button type="button" className={styles.dragHandle} aria-label={ui('reorderValueUseArrowKeysOrDrag', { value: perspective.name })} disabled={saving || !!query.trim()} draggable={!saving && !query.trim()} onDragEnd={() => setDraggedId(null)} onDragStart={(event) => dragStart(event, perspective.id)} onKeyDown={(event) => moveWithKeyboard(event, perspective.id)}><GripVertical size={14} /></button>
              {avatarControl(perspective)}
              <button type="button" className={styles.savedSelect} onClick={() => void onSelect(perspective)} disabled={saving} aria-describedby={rowTooltip?.id === perspective.id ? 'perspective-row-tooltip' : undefined} onPointerEnter={(event) => showRowTooltip(event.currentTarget, perspective)} onPointerLeave={hideRowTooltip} onFocus={(event) => showRowTooltip(event.currentTarget, perspective)} onBlur={hideRowTooltip}>
                {rowCopy(perspective)}
                {active?.id === perspective.id && <Check size={15} />}
              </button>
              <span className={styles.rowActions}>
                {editorActions(perspective)}
                <button type="button" className={`${styles.pinButton} ${styles.pinnedButton}`} aria-label={ui('unpinValueFromChat', { value: perspective.name })} aria-pressed="true" onClick={() => void onTogglePin(perspective.id)} disabled={saving}><PinOff size={14} /></button>
                {!perspective.builtIn && <button type="button" className={styles.deleteButton} aria-label={ui('deleteValue', { value: perspective.name })} onClick={() => { if (window.confirm(ui('deleteConfirmation', { value: perspective.name }))) void onDelete(perspective.id); }} disabled={saving}><Trash2 size={14} /></button>}
              </span>
            </div>
          ))}
          {!loading && visiblePinned.length === 0 && <div className={styles.empty}>{query.trim() ? ui('noPinnedMatches') : ui('pinPersonasBelowToShowThemInChat')}</div>}

          <div className={styles.libraryHeader}><h3>{ui('allBrains')}</h3><span>{loading ? ui('loading') : perspectives.length}</span></div>
          <input className={styles.librarySearch} value={query} onChange={(event) => setQuery(event.target.value)} placeholder={ui('searchByNameOrExpertise')} aria-label={ui('searchBrains')} />
          <div className={styles.libraryViewSwitch} role="group" aria-label={ui('brainLibraryView')}>
            <button type="button" aria-pressed={libraryView === 'list'} className={libraryView === 'list' ? styles.libraryViewActive : ''} disabled={saving} onClick={() => onViewChange('list')}><ListIcon size={13} />{ui('list')}</button>
            <button type="button" aria-pressed={libraryView === 'categories'} className={libraryView === 'categories' ? styles.libraryViewActive : ''} disabled={saving} onClick={() => onViewChange('categories')}><Layers3 size={13} />{ui('categories')}</button>
          </div>
          {libraryView === 'list' ? visibleAvailable.map((perspective) => availableRow(perspective)) : (
            <div className={styles.categoryStack}>
              {[...categoryGroups, ...(uncategorized.length ? [{ id: 'uncategorized', label: ui('uncategorized'), items: uncategorized }] : [])].map((group) => (
                <details className={styles.categoryGroup} key={group.id} open={query.trim() ? true : undefined}>
                  <summary><span>{group.label}</span><small>{group.items.length}</small></summary>
                  <div>{group.items.map((perspective) => availableRow(perspective, `${group.id}-${perspective.id}`))}</div>
                </details>
              ))}
            </div>
          )}
          {visibleAvailable.length === 0 && query.trim() && <div className={styles.empty}>{ui('noOtherBrainsMatch')}{query.trim()}”.</div>}
        </section>

        <div className={styles.createPane}>
        <section className={styles.createSection}>
          <h3>{ui('createABrain')}</h3>
          <div className={styles.modeSwitch}>
            <button type="button" className={mode === 'youtube' ? styles.modeActive : ''} onClick={() => setMode('youtube')}><PlayCircle size={15} />YouTube</button>
            <button type="button" className={mode === 'manual' ? styles.modeActive : ''} onClick={() => setMode('manual')}><FileText size={15} />{ui('fileOrTranscript')}</button>
          </div>
          <label className={styles.field}><span>{ui('name')} <small>{ui('optionalHint')}</small></span><input value={name} maxLength={100} onChange={(event) => setName(event.target.value)} placeholder={ui('useTheChannelOrFileName')} /></label>
          {mode === 'youtube' ? (
            <YoutubeSourcePane state={youtube} category={category} categoryLabel={selectedCategoryLabel} categoryField={categoryField} />
          ) : (
            <>
              {categoryField}
              <label className={styles.fileButton}><input type="file" accept=".txt,.md,.srt,.vtt,audio/*,video/*" onChange={(event) => void readFile(event)} /><FileText size={15} />{ui('chooseTranscriptAudioOrVideo')}</label>
              <label className={`${styles.field} ${manualTranscriptIncomplete ? styles.transcriptIncomplete : ''}`}>
                <span>{ui('transcript')}</span>
                <textarea
                  value={manualTranscript}
                  onChange={(event) => setManualTranscript(event.target.value)}
                  placeholder={ui('pasteAtLeast200Characters')}
                  rows={7}
                  aria-describedby="brain-transcript-requirement"
                  aria-invalid={manualTranscriptIncomplete || undefined}
                />
                <span
                  id="brain-transcript-requirement"
                  className={`${styles.transcriptRequirement} ${manualTranscriptIncomplete ? styles.transcriptWarning : manualTranscriptChars >= MIN_MANUAL_TRANSCRIPT_CHARS ? styles.transcriptReady : ''}`}
                >
                  <span>{manualTranscriptIncomplete ? ui('remainingTranscriptCharacters', { value: manualTranscriptRemaining }) : manualTranscriptChars >= MIN_MANUAL_TRANSCRIPT_CHARS ? ui('transcriptIsReady') : ui('minimum200CharactersRequired')}</span>
                  <span>{manualTranscriptChars} {ui('transcriptMinimum')}</span>
                </span>
              </label>
            </>
          )}
          {(error || stateError) && <div className={styles.error} role="alert">{error || stateError}</div>}
        </section>
        <div className={styles.createFooter}>
        {(submitting || buildOperations.length > 0) && <div className={styles.buildActivityDock} data-brain-build-activity>
            {submitting && <div role="status" aria-live="polite">{ui('startingBrainBuild')}<BrainProgressBar label={ui('brainStarting')} /></div>}
            {buildOperations.length > 0 && <section className={styles.buildOperations} aria-label={ui('brainBuilds')}>
              <h3>{ui('buildActivity')}</h3>
              {[...buildOperations].sort((a, b) => Number(b.status === 'queued' || b.status === 'running') - Number(a.status === 'queued' || a.status === 'running')).map(operation => {
                const running = operation.status === 'queued' || operation.status === 'running';
                return <div key={operation.jobId} className={styles.buildOperation}>
                  <BrainBuildProgress operation={operation} statusError={buildStatusError} />
                  {running && onCancelBuild && <button type="button" disabled={buildPending} onClick={() => void onCancelBuild(operation.jobId).catch(() => {})}>{ui('cancelBuild')}</button>}
                  {!running && operation.status === 'completed' && operation.perspective && active?.id !== operation.perspective.id && <button type="button" disabled={saving} onClick={() => void onSelect(operation.perspective!)}>{ui('useBrain')}</button>}
                  {!running && <button type="button" onClick={() => setDismissedBuildIds(previous => new Set(previous).add(operation.jobId))}>{ui('dismiss')}</button>}
                </div>;
              })}
            </section>}
        </div>}
        <div className={styles.createActions}>
          <span>{working || saving || buildPending ? ui('savingBrainChanges') : mode === 'youtube' && youtube.source && !youtube.confirmed ? ui('reviewTheSourcesChooseACategoryThenConfirm') : ui('identityIsAISimulatedVoiceIsNeverCloned')}</span>
          <button className={styles.primaryButton} type="button" disabled={loading || !canBuild || working || youtube.working || saving || buildPending || buildOperations.some(operation => operation.status === 'queued' || operation.status === 'running')} onClick={() => void build()}>{working || saving ? <LoaderCircle className={styles.spin} size={15} /> : null}{ui('buildBrain')}</button>
        </div>
        </div>
        </div>
      </div>
      {rowTooltip && (
        <div
          id="perspective-row-tooltip"
          className={`${styles.rowTooltip} ${rowTooltip.above ? styles.rowTooltipAbove : ''}`}
          role="tooltip"
          style={{ left: rowTooltip.left, top: rowTooltip.top }}
        >
          <strong>{rowTooltip.name}</strong>
          <span>{rowTooltip.detail}</span>
        </div>
      )}
    </dialog>
    </AppOverlay>
  );
}
