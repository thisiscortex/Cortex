'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { useLocale, useTranslations } from 'next-intl';
import { AlertTriangle, Check, ChevronLeft, ChevronRight, Copy, ExternalLink, FileCode, FileQuestion, FileText, FolderOpen, Image as ImageGlyph, Maximize2, MoreHorizontal, RefreshCw, X, ZoomIn, ZoomOut } from 'lucide-react';
import { AppOverlay } from '../NativeViewOcclusion';
import { MarkdownPathContext, MarkdownProjectPathContext } from '../markdown/MarkdownPathContext';
import MarkdownMessage from '../markdown/MarkdownMessage';
import type { FileTargetLocation } from '@/lib/file-viewer/types';
import { fileViewerBridge, openLocalFile, revealLocalFile } from '@/lib/file-viewer/client';
import { openHtmlPreview } from '@/lib/file-preview/client';
import { ipcErrorMessage } from '@/lib/ipc-error-message';
import { writeClipboard } from '@/lib/clipboard';
import { useAppStore } from '@/lib/stores/app-store';
import { FileViewerText } from './FileViewerText';
import { FileViewerMedia } from './FileViewerMedia';
import { HtmlFilePreview } from './HtmlFilePreview';
import { useFileViewerRead } from './useFileViewerRead';
import { copyImageToClipboard } from '../media-preview/copyImage';
import { MEDIA_ZOOM_MAX, MEDIA_ZOOM_MIN, MEDIA_ZOOM_STEP, useImageZoom } from '../media-preview/useImageZoom';
import styles from './file-viewer.module.css';

function formatFileSize(bytes: number, locale: string): string {
  if (bytes < 1024) return `${bytes} B`;
  const units = ['KB', 'MB', 'GB', 'TB'];
  let value = bytes / 1024;
  let unit = 0;
  while (value >= 1024 && unit < units.length - 1) { value /= 1024; unit += 1; }
  return `${new Intl.NumberFormat(locale, { maximumFractionDigits: value < 10 ? 1 : 0 }).format(value)} ${units[unit]}`;
}

function formatModifiedTime(value: number, locale: string): string {
  const elapsed = Date.now() - value;
  const formatter = new Intl.RelativeTimeFormat(locale, { numeric: 'auto' });
  if (Math.abs(elapsed) < 60_000) return formatter.format(0, 'second');
  if (Math.abs(elapsed) < 3_600_000) return formatter.format(-Math.round(elapsed / 60_000), 'minute');
  if (Math.abs(elapsed) < 86_400_000) return formatter.format(-Math.round(elapsed / 3_600_000), 'hour');
  if (Math.abs(elapsed) < 604_800_000) return formatter.format(-Math.round(elapsed / 86_400_000), 'day');
  return new Intl.DateTimeFormat(locale, { dateStyle: 'medium' }).format(new Date(value));
}

function fileTypeLabel(kind: string, language: string | undefined, labels: Record<string, string>): string {
  if (language) return language.replace(/(^|[-_])\w/g, (value) => value.replace(/[-_]/, '').toUpperCase());
  return labels[kind] || labels.unsupported;
}

function locationLabel(path: string, fallback: string): string {
  const parts = path.split(/[\\/]/).filter(Boolean);
  return parts.slice(Math.max(0, parts.length - 3), -1).join(' / ') || fallback;
}

export function FileViewerPanel({ target, onClose, embedded = false }: { target: FileTargetLocation; onClose: () => void; embedded?: boolean }) {
  const t = useTranslations('fileViewer');
  const tZoom = useTranslations('mediaPreview');
  const locale = useLocale();
  const panel = useRef<HTMLDivElement>(null);
  const actions = useRef<HTMLDetailsElement>(null);
  const resizeCleanup = useRef<(() => void) | null>(null);
  const copyTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [width, setWidth] = useState<number>();
  const [source, setSource] = useState(false);
  const [htmlRevision, setHtmlRevision] = useState(0);
  const [pathCopied, setPathCopied] = useState(false);
  const [imageCopied, setImageCopied] = useState(false);
  const imageCopyTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [mediaReady, setMediaReady] = useState(false);
  const [pdfZoom, setPdfZoom] = useState(100);
  const read = useFileViewerRead(target);
  const previewError = useAppStore((state) => state.filePreviewError);
  const clearPreviewError = useAppStore((state) => state.setFilePreviewError);
  const page = read.page;
  const fileName = page?.name || target.path.split(/[\\/]/).pop() || target.path;
  const filePath = page?.path || target.path;
  const html = page?.kind === 'text' && /\.html?$/i.test(filePath);
  const HeaderIcon = page?.kind === 'text' ? FileCode : FileText;
  const mediaIdentity = page ? `${page.path}:${page.mtimeMs}` : target.path;
  const imageZoom = useImageZoom({ active: page?.kind === 'image' && mediaReady, identity: mediaIdentity });
  const zoomableMedia = page?.kind === 'image' || page?.kind === 'pdf';
  const zoomValue = page?.kind === 'image' ? imageZoom.roundedZoom : pdfZoom;
  useEffect(() => {
    const htmlTarget = /\.html?$/i.test(target.path);
    setSource(!!target.line || (htmlTarget && target.preferredView !== 'ui'));
  }, [target.path, target.line, target.preferredView]);
  useEffect(() => { setMediaReady(false); setPdfZoom(100); }, [mediaIdentity]);
  useEffect(() => {
    const previous = document.activeElement as HTMLElement | null;
    panel.current?.focus();
    const focus = () => panel.current?.focus();
    const containFocus = (event: FocusEvent) => {
      const target = event.target as Element | null;
      if (target && !panel.current?.contains(target) && !target.closest('[data-file-viewer-menu]')) panel.current?.focus();
    };
    const closeActions = (event: PointerEvent) => {
      if (actions.current?.open && !actions.current.contains(event.target as Node)) actions.current.open = false;
    };
    window.addEventListener('cortex:file-viewer-focus', focus);
    if (!embedded) document.addEventListener('focusin', containFocus);
    document.addEventListener('pointerdown', closeActions);
    return () => { window.removeEventListener('cortex:file-viewer-focus', focus); document.removeEventListener('focusin', containFocus); document.removeEventListener('pointerdown', closeActions); resizeCleanup.current?.(); if (copyTimer.current) clearTimeout(copyTimer.current); if (imageCopyTimer.current) clearTimeout(imageCopyTimer.current); if (previous?.isConnected) previous.focus(); };
  }, [embedded]);
  const act = (action: () => Promise<unknown>) => { void action().catch((reason: unknown) => read.setError(ipcErrorMessage(reason, t('actionFailed')))); };
  const requestPdfZoom = useCallback(async (requested: number) => {
    const bridge = fileViewerBridge();
    if (!bridge?.setPdfZoom) throw new Error(t('desktopRequired'));
    const next = Math.max(MEDIA_ZOOM_MIN, Math.min(MEDIA_ZOOM_MAX, requested));
    const applied = await bridge.setPdfZoom(next);
    setPdfZoom(applied.zoom);
  }, [t]);
  const applyPdfZoom = (requested: number) => {
    void requestPdfZoom(requested).catch((reason: unknown) => read.setError(ipcErrorMessage(reason, t('actionFailed'))));
  };
  const syncInitialPdfZoom = useCallback(async () => {
    const bridge = fileViewerBridge();
    if (!bridge?.getPdfZoom) throw new Error(t('desktopRequired'));
    const current = await bridge.getPdfZoom();
    setPdfZoom(current.zoom);
  }, [t]);
  const zoomOut = page?.kind === 'image' ? imageZoom.zoomOut : () => applyPdfZoom(pdfZoom - MEDIA_ZOOM_STEP);
  const zoomIn = page?.kind === 'image' ? imageZoom.zoomIn : () => applyPdfZoom(pdfZoom + MEDIA_ZOOM_STEP);
  const resetZoom = page?.kind === 'image' ? imageZoom.resetZoom : () => applyPdfZoom(100);
  const canZoomOut = page?.kind === 'image' ? imageZoom.canZoomOut : mediaReady && pdfZoom > MEDIA_ZOOM_MIN;
  const canZoomIn = page?.kind === 'image' ? imageZoom.canZoomIn : mediaReady && pdfZoom < MEDIA_ZOOM_MAX;
  const pick = () => act(async () => {
    const bridge = fileViewerBridge();
    if (!bridge) throw new Error(t('desktopRequired'));
    const chosen = await bridge.pick();
    if (chosen) openLocalFile(chosen);
  });
  const copyPath = () => act(async () => {
    await writeClipboard(page?.path || target.path);
    setPathCopied(true);
    if (copyTimer.current) clearTimeout(copyTimer.current);
    copyTimer.current = setTimeout(() => setPathCopied(false), 1500);
  });
  const copyImage = () => act(async () => {
    if (!page?.base64) throw new Error(t('mediaNoBytes'));
    await copyImageToClipboard(page.base64, page.mime || 'image/png');
    setImageCopied(true);
    if (imageCopyTimer.current) clearTimeout(imageCopyTimer.current);
    imageCopyTimer.current = setTimeout(() => setImageCopied(false), 1500);
  });
  const reload = () => {
    if (html) setHtmlRevision((value) => value + 1);
    read.reload();
  };
  const setBoundedWidth = (value: number) => setWidth(Math.max(320, Math.min(window.innerWidth - 16, value)));
  const beginResize = (event: React.PointerEvent) => {
    event.preventDefault();
    resizeCleanup.current?.();
    const start = event.clientX;
    const original = panel.current!.getBoundingClientRect().width;
    const move = (event: PointerEvent) => setBoundedWidth(original + start - event.clientX);
    const stop = () => { window.removeEventListener('pointermove', move); window.removeEventListener('pointerup', stop); };
    resizeCleanup.current = stop;
    window.addEventListener('pointermove', move); window.addEventListener('pointerup', stop, { once: true });
  };
  const content = (
    <section ref={panel} role={embedded ? 'region' : 'dialog'} aria-modal={embedded ? undefined : true} aria-label={t('title')} data-file-viewer tabIndex={-1} className={`${styles.panel}${embedded ? ` ${styles.embeddedPanel}` : ''}`} style={!embedded && width ? { width } : undefined}
      onKeyDown={(event) => {
        event.stopPropagation();
        if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'f') {
          const find = panel.current?.querySelector<HTMLInputElement>('[data-file-viewer-find]');
          if (find) { event.preventDefault(); find.focus(); }
          else if (page?.kind === 'markdown') {
            event.preventDefault(); setSource(true);
            requestAnimationFrame(() => panel.current?.querySelector<HTMLInputElement>('[data-file-viewer-find]')?.focus());
          }
        }
        if (event.key === 'Escape') {
          event.preventDefault();
          if (actions.current?.open) {
            actions.current.open = false;
            actions.current.querySelector<HTMLElement>('summary')?.focus();
          } else onClose();
        }
        if (embedded || event.key !== 'Tab') return;
        const items = [...panel.current!.querySelectorAll<HTMLElement>('button:not(:disabled), summary, input, select, textarea, [tabindex="0"], audio, video, iframe')].filter((item) => item.getClientRects().length);
        const first = items[0], last = items.at(-1);
        if (event.shiftKey && (document.activeElement === first || document.activeElement === panel.current)) { event.preventDefault(); last?.focus(); }
        else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first?.focus(); }
      }}>
      {!embedded && <div className={styles.resize} role="separator" aria-label={t('resize')} aria-orientation="vertical" aria-valuemin={320} aria-valuemax={window.innerWidth} aria-valuenow={Math.round(width ?? Math.min(960, window.innerWidth * .85))} tabIndex={0}
        onPointerDown={beginResize} onKeyDown={(event) => { if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') { event.preventDefault(); setBoundedWidth(panel.current!.clientWidth + (event.key === 'ArrowLeft' ? 40 : -40)); } }} />}
      <header className={styles.header}>
        <div className={styles.headerIdentity}>
          <span className={styles.iconTile} aria-hidden="true"><HeaderIcon size={18} strokeWidth={1.9} /></span>
          <div className={styles.titleBlock}>
            <strong className={styles.fileName}>{fileName}</strong>
            {page && <small className={styles.metadata}><span>{fileTypeLabel(page.kind, page.language, {
              text: t('typeText'), markdown: t('typeMarkdown'), image: t('typeImage'), pdf: t('typePdf'), video: t('typeVideo'), audio: t('typeAudio'), unsupported: t('typeFile'),
            })}</span><span>{formatFileSize(page.size, locale)}</span><span>{t('modified', { value: formatModifiedTime(page.mtimeMs, locale) })}</span></small>}
            <details className={styles.pathDetails}>
              <summary title={filePath}>{locationLabel(filePath, t('fileLocation'))}</summary>
              <code>{filePath}</code>
            </details>
          </div>
        </div>
        <button className={styles.closeButton} onClick={onClose} aria-label={t('close')} title={t('close')}><X size={17} aria-hidden="true" /><span className={styles.srOnly}>{t('close')}</span></button>
      </header>
      <div className={styles.commandBar}>
        <button className={styles.primaryAction} onClick={reload} disabled={read.loading}><RefreshCw size={14} aria-hidden="true" />{t('reload')}</button>
        {page?.kind === 'image' && (
          <button className={styles.primaryAction} type="button" onClick={copyImage} disabled={!mediaReady} title={t('copyImage')}>
            {imageCopied ? <Check size={14} aria-hidden="true" /> : <ImageGlyph size={14} aria-hidden="true" />}
            <span role="status">{imageCopied ? t('imageCopied') : t('copyImage')}</span>
          </button>
        )}
        <details ref={actions} className={styles.actionMenu}>
          <summary data-file-viewer-more className={styles.actionMenuSummary} aria-label={t('moreActions')} title={t('moreActions')}><MoreHorizontal size={16} aria-hidden="true" /><span>{t('more')}</span></summary>
          <div className={styles.actionMenuPopover}>
            <button data-file-viewer-choose onClick={() => { if (actions.current) actions.current.open = false; pick(); }}><FolderOpen size={15} aria-hidden="true" /><span>{t('chooseAnotherFile')}</span></button>
            <button data-file-viewer-reveal onClick={() => { if (actions.current) actions.current.open = false; act(() => revealLocalFile(filePath)); }}><FolderOpen size={15} aria-hidden="true" /><span>{t('showInFileManager')}</span></button>
            <button data-file-viewer-copy-path onClick={() => { if (actions.current) actions.current.open = false; copyPath(); }}>{pathCopied ? <Check size={15} aria-hidden="true" /> : <Copy size={15} aria-hidden="true" />}<span role="status">{pathCopied ? t('pathCopied') : t('copyPath')}</span></button>
            <button onClick={() => { if (actions.current) actions.current.open = false; act(async () => { const bridge = fileViewerBridge(); if (!bridge) throw new Error(t('desktopRequired')); await bridge.openExternal(filePath); }); }}><ExternalLink size={15} aria-hidden="true" /><span>{t('openInDefaultApp')}</span></button>
          </div>
        </details>
        <span className={styles.toolbarSpacer} />
        {html && <button className={styles.iconButton} type="button" onClick={() => openHtmlPreview(filePath)} title={t('openHtmlWindow')} aria-label={t('openHtmlWindow')}><Maximize2 size={15} aria-hidden="true" /></button>}
        {zoomableMedia && <div className={styles.zoomControls} role="group" aria-label={tZoom('zoomControls')}>
          <button className={styles.iconButton} type="button" onClick={zoomOut} disabled={!canZoomOut} title={tZoom('zoomOut')} aria-label={tZoom('zoomOut')}><ZoomOut size={15} aria-hidden="true" /></button>
          <button className={styles.zoomValue} type="button" onClick={resetZoom} disabled={!mediaReady || zoomValue === 100} title={tZoom('resetZoom')} aria-label={tZoom('resetZoom')}>{zoomValue}%</button>
          <button className={styles.iconButton} type="button" onClick={zoomIn} disabled={!canZoomIn} title={tZoom('zoomIn')} aria-label={tZoom('zoomIn')}><ZoomIn size={15} aria-hidden="true" /></button>
        </div>}
        {html
          ? <div className={styles.segment} aria-label={t('htmlView')}><button className={styles.segmentButton} aria-pressed={!source} onClick={() => setSource(false)}>{t('ui')}</button><button className={styles.segmentButton} aria-pressed={source} onClick={() => setSource(true)}>{t('code')}</button></div>
          : page?.kind === 'markdown' && <div className={styles.segment} aria-label={t('markdownView')}><button className={styles.segmentButton} aria-pressed={!source} onClick={() => setSource(false)}>{t('rendered')}</button><button className={styles.segmentButton} aria-pressed={source} onClick={() => setSource(true)}>{t('source')}</button></div>}
      </div>
      {read.error && <div role="alert" className={`${styles.notice} ${styles.errorNotice}`}><AlertTriangle size={17} aria-hidden="true" /><div><strong>{t('couldNotOpen')}</strong><details className={styles.errorDetails}><summary>{t('viewDetails')}</summary><span>{read.error}</span></details></div></div>}
      {previewError && <div role="alert" className={`${styles.notice} ${styles.errorNotice}`}><AlertTriangle size={17} aria-hidden="true" /><div><strong>{t('previewCouldNotOpen')}</strong><details className={styles.errorDetails}><summary>{t('viewDetails')}</summary><span>{previewError}</span></details></div><button className={styles.ghostButton} onClick={() => clearPreviewError(null)}>{t('dismiss')}</button></div>}
      {read.loading && !page && <div role="status" className={styles.loadingState}><span className={styles.spinner} aria-hidden="true" /><span>{t('opening', { name: fileName })}</span></div>}
      {page && <div className={styles.content}>
        {target.line && target.line >= read.startLine + (page.text?.split('\n').length || 1) && <p className={styles.notice}>{t('lineOutside')}</p>}
        {page.kind === 'unsupported' ? <div className={styles.emptyState}><FileQuestion size={28} aria-hidden="true" /><strong>{t('unsupportedTitle')}</strong><span>{t('unsupportedBody')}</span></div>
          : html && !source && page.truncated ? <div className={styles.emptyState}><FileQuestion size={28} aria-hidden="true" /><strong>{t('htmlPreviewTooLarge')}</strong><span>{t('htmlPreviewTooLargeBody')}</span></div>
          : html && !source ? <HtmlFilePreview html={page.text || ''} title={fileName} revision={htmlRevision} />
          : page.kind === 'markdown' && !source ? <div className={styles.markdown}><MarkdownProjectPathContext.Provider value={target.projectRoot}><MarkdownPathContext.Provider value={page.path.replace(/[\\/][^\\/]*$/, '')}><MarkdownMessage text={page.text || ''} /></MarkdownPathContext.Provider></MarkdownProjectPathContext.Provider></div>
          : page.kind === 'text' || page.kind === 'markdown' ? <FileViewerText text={page.text || ''} language={page.language} target={target} startLine={read.startLine} highlightPrefix={read.highlightPrefix} />
          : <FileViewerMedia page={page} imageZoom={imageZoom} pdfZoom={pdfZoom} onReadyChange={setMediaReady} onPdfLoad={syncInitialPdfZoom} />}
      </div>}
      {page && (!html || source) && (page.nextOffset !== null || read.canBack || page.truncated) && <footer className={styles.footer}>
        <button disabled={!read.canBack || read.loading} onClick={read.back}><ChevronLeft size={14} aria-hidden="true" />{t('previous')}</button>
        <div className={styles.paginationText}><strong>{t('pageNumber', { number: read.pageNumber })}</strong>{page.truncated && <span>{t('largeFile')}</span>}<details><summary>{t('details')}</summary><span>{t('byteRange', { start: page.offset, end: page.nextOffset ?? page.size, size: page.size })}{page.offset > 0 && !read.highlightPrefix ? ` ${t('syntaxRestarts')}` : ''}</span></details></div>
        <button disabled={page.nextOffset === null || read.loading} onClick={read.next}>{t('next')}<ChevronRight size={14} aria-hidden="true" /></button>
      </footer>}
    </section>
  );
  if (embedded) return content;
  return <AppOverlay className={styles.backdrop} onPointerDown={(event) => {
    if (event.target === event.currentTarget) onClose();
  }}>{content}</AppOverlay>;
}
