'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { useTranslations } from 'next-intl';
import { createPortal } from 'react-dom';
import { Check, Copy, Download, FileText, X, ZoomIn, ZoomOut } from 'lucide-react';
import { AppOverlay } from './NativeViewOcclusion';
import { copyImageBlob } from './media-preview/copyImage';
import { useImageZoom } from './media-preview/useImageZoom';

export interface MediaPreviewItem {
  kind: 'image' | 'document';
  /** Display name / download filename. */
  name: string;
  /** Same-origin proxy URL that serves the full file bytes. */
  href: string;
  /** Uppercase-friendly extension label for the document placeholder. */
  extension?: string;
}

/**
 * Reusable lightbox for previewing a proxied ChatGPT library file. Images render
 * inline; documents show a placeholder with a download action (inline document
 * rendering is intentionally deferred). Rendered through a portal so the side
 * chat's overflow can't clip it, and dismissed on backdrop click or Escape.
 */
export default function MediaPreviewModal({
  item,
  onClose,
}: {
  item: MediaPreviewItem | null;
  onClose: () => void;
}) {
  const ui = useTranslations('interfaceLabels');
  const t = useTranslations('mediaPreview');
  const [mounted, setMounted] = useState(false);
  const [imageState, setImageState] = useState<{
    href: string;
    status: 'ready' | 'error';
  } | null>(null);
  const imageStatus = item && imageState?.href === item.href ? imageState.status : 'loading';
  const zoom = useImageZoom({
    active: item?.kind === 'image' && imageStatus === 'ready',
    identity: item?.href,
  });

  const [copyState, setCopyState] = useState<'idle' | 'copied' | 'failed'>('idle');
  const copyTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const href = item?.href;

  useEffect(() => setMounted(true), []);
  useEffect(() => {
    setCopyState('idle');
    return () => { if (copyTimer.current) clearTimeout(copyTimer.current); };
  }, [href]);

  const copyImage = useCallback(async () => {
    if (!href) return;
    let next: 'copied' | 'failed' = 'copied';
    try {
      const response = await fetch(href);
      if (!response.ok) throw new Error('image_fetch_failed');
      await copyImageBlob(await response.blob());
    } catch { next = 'failed'; }
    setCopyState(next);
    if (copyTimer.current) clearTimeout(copyTimer.current);
    copyTimer.current = setTimeout(() => setCopyState('idle'), 2200);
  }, [href]);

  useEffect(() => {
    if (!item) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.stopPropagation();
        onClose();
      }
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [item, onClose]);

  if (!mounted || !item) return null;

  return createPortal(
    <AppOverlay
      className="media-preview-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label={ui('previewValue', { value: item.name })}
      onClick={onClose}
    >
      <div className="media-preview-panel" onClick={(event) => event.stopPropagation()}>
        <div className="media-preview-header">
          <span className="media-preview-title" title={item.name}>{item.name}</span>
          {item.kind === 'image' ? (
            <div className="media-preview-zoom-controls" role="group" aria-label={t('zoomControls')}>
              <button
                type="button"
                className="media-preview-action"
                onClick={zoom.zoomOut}
                disabled={!zoom.canZoomOut}
                title={t('zoomOut')}
                aria-label={t('zoomOut')}
              >
                <ZoomOut size={16} strokeWidth={1.8} aria-hidden="true" />
              </button>
              <button
                type="button"
                className="media-preview-zoom-value"
                onClick={zoom.resetZoom}
                disabled={imageStatus !== 'ready' || zoom.roundedZoom === 100}
                title={t('resetZoom')}
                aria-label={t('resetZoom')}
              >
                {zoom.roundedZoom}%
              </button>
              <button
                type="button"
                className="media-preview-action"
                onClick={zoom.zoomIn}
                disabled={!zoom.canZoomIn}
                title={t('zoomIn')}
                aria-label={t('zoomIn')}
              >
                <ZoomIn size={16} strokeWidth={1.8} aria-hidden="true" />
              </button>
            </div>
          ) : null}
          {item.kind === 'image' ? (
            <button
              type="button"
              className="media-preview-action media-preview-copy"
              data-state={copyState}
              onClick={() => void copyImage()}
              disabled={imageStatus !== 'ready'}
              title={copyState === 'copied' ? t('imageCopied') : copyState === 'failed' ? t('copyImageFailed') : t('copyImage')}
              aria-label={copyState === 'copied' ? t('imageCopied') : copyState === 'failed' ? t('copyImageFailed') : t('copyImage')}
            >
              {copyState === 'copied' ? <Check size={17} strokeWidth={2.6} aria-hidden="true" /> : <Copy size={16} strokeWidth={1.8} aria-hidden="true" />}
              {copyState !== 'idle' ? (
                <span className="media-preview-copy-tip" role="status">{copyState === 'copied' ? t('imageCopied') : t('copyImageFailed')}</span>
              ) : null}
            </button>
          ) : null}
          <a
            className="media-preview-action"
            href={item.href}
            download={item.name}
            title={t("download")}
            aria-label={ui('downloadValue', { value: item.name })}
          >
            <Download size={16} strokeWidth={1.8} aria-hidden="true" />
          </a>
          <button
            type="button"
            className="media-preview-action"
            onClick={onClose}
            title={t("close")}
            aria-label={t("close")}
          >
            <X size={16} strokeWidth={1.8} aria-hidden="true" />
          </button>
        </div>

        <div
          ref={zoom.viewportRef}
          className="media-preview-body"
          data-pannable={zoom.pannable ? 'true' : 'false'}
          data-dragging={zoom.dragging ? 'true' : 'false'}
          {...zoom.dragHandlers}
        >
          {item.kind === 'image' ? (
            <div className={`media-preview-stage${zoom.scaled ? ' media-preview-stage--scaled' : ''}`}>
              {imageStatus === 'loading' ? <div className="media-preview-hint">{t("loading")}</div> : null}
              {imageStatus === 'error' ? <div className="media-preview-hint">{t("couldNotLoad")}</div> : null}
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                ref={zoom.imageRef}
                className="media-preview-image"
                src={item.href}
                alt={item.name}
                role="button"
                draggable={false}
                tabIndex={imageStatus === 'ready' ? 0 : -1}
                aria-label={zoom.zoomPercent <= 100 ? t('doubleClickZoomIn') : t('doubleClickZoomOut')}
                data-zoom={zoom.roundedZoom}
                data-zoomed={zoom.zoomPercent > 100 ? 'true' : 'false'}
                style={{
                  display: imageStatus === 'ready' ? 'block' : 'none',
                  ...zoom.imageStyle,
                }}
                onDoubleClick={zoom.onDoubleClick}
                onKeyDown={zoom.onKeyDown}
                onLoad={() => setImageState({ href: item.href, status: 'ready' })}
                onError={() => setImageState({ href: item.href, status: 'error' })}
              />
            </div>
          ) : (
            <div className="media-preview-placeholder">
              <FileText size={40} strokeWidth={1.4} aria-hidden="true" />
              <span className="media-preview-placeholder-name">{item.name}</span>
              {item.extension ? (
                <span className="media-preview-placeholder-ext">{item.extension.toUpperCase()}</span>
              ) : null}
              <a className="media-preview-download-btn" href={item.href} download={item.name}>
                <Download size={15} strokeWidth={1.8} aria-hidden="true" />
                {ui('download')}
              </a>
            </div>
          )}
        </div>
      </div>
    </AppOverlay>,
    document.body,
  );
}
