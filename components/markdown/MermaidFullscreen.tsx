'use client';

import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useTranslations } from 'next-intl';
import { X, ZoomIn, ZoomOut } from 'lucide-react';
import { AppOverlay } from '@/components/NativeViewOcclusion';
import { useMermaidZoom } from './useMermaidZoom';
import styles from '@cortex/chat-markdown/styles.css';

export default function MermaidFullscreen({
  open,
  svg,
  identity,
  onClose,
}: {
  open: boolean;
  svg: string;
  identity: string;
  onClose: () => void;
}) {
  const t = useTranslations('markdown');
  const media = useTranslations('mediaPreview');
  const [mounted, setMounted] = useState(false);
  const panelRef = useRef<HTMLDivElement>(null);
  const closeRef = useRef<HTMLButtonElement>(null);
  const zoom = useMermaidZoom({ active: open, identity });

  useEffect(() => setMounted(true), []);

  useEffect(() => {
    if (!open) return;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    closeRef.current?.focus();
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        event.stopPropagation();
        onClose();
        return;
      }
      if (event.key !== 'Tab') return;
      const focusable = [...(panelRef.current?.querySelectorAll<HTMLElement>(
        'button:not(:disabled), [href], [tabindex]:not([tabindex="-1"])',
      ) ?? [])].filter((element) => !element.hasAttribute('disabled'));
      if (!focusable.length) return;
      const first = focusable[0];
      const last = focusable.at(-1)!;
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    };
    window.addEventListener('keydown', onKey, true);
    return () => {
      document.body.style.overflow = previousOverflow;
      window.removeEventListener('keydown', onKey, true);
    };
  }, [onClose, open]);

  if (!mounted || !open) return null;

  return createPortal(
    <AppOverlay
      className={styles.mermaidFullscreenBackdrop}
      role="dialog"
      aria-modal="true"
      aria-label={t('mermaidDiagram')}
      data-mermaid-fullscreen
      onClick={onClose}
    >
      <div ref={panelRef} className={styles.mermaidFullscreenPanel} onClick={(event) => event.stopPropagation()}>
        <div className={styles.mermaidFullscreenHeader}>
          <span className={styles.mermaidFullscreenTitle}>Mermaid</span>
          <div className={styles.mermaidFullscreenControls} role="group" aria-label={media('zoomControls')}>
            <button type="button" onClick={zoom.zoomOut} disabled={!zoom.canZoomOut} aria-label={media('zoomOut')} title={media('zoomOut')}>
              <ZoomOut size={17} strokeWidth={1.9} aria-hidden="true" />
            </button>
            <button type="button" className={styles.mermaidFullscreenZoom} onClick={zoom.resetZoom} disabled={zoom.roundedZoom === 100} aria-label={media('resetZoom')} title={media('resetZoom')}>
              {zoom.roundedZoom}%
            </button>
            <button type="button" onClick={zoom.zoomIn} disabled={!zoom.canZoomIn} aria-label={media('zoomIn')} title={media('zoomIn')}>
              <ZoomIn size={17} strokeWidth={1.9} aria-hidden="true" />
            </button>
          </div>
          <button ref={closeRef} type="button" className={styles.mermaidFullscreenClose} onClick={onClose} aria-label={t('closeFullscreen')} title={t('closeFullscreen')}>
            <X size={18} strokeWidth={1.9} aria-hidden="true" />
          </button>
        </div>
        <div
          ref={zoom.viewportRef}
          className={styles.mermaidFullscreenViewport}
          data-mermaid-viewport
          data-zoom={zoom.zoomPercent}
          data-pan-x={zoom.panX}
          data-pan-y={zoom.panY}
          data-pannable={zoom.pannable || undefined}
          data-dragging={zoom.dragging || undefined}
          {...zoom.dragHandlers}
        >
          <div className={styles.mermaidFullscreenStage}>
            <div
              ref={zoom.diagramRef}
              className={`${styles.mermaidFullscreenDiagram}${zoom.scaled ? ` ${styles.mermaidFullscreenDiagramScaled}` : ''}`}
              style={zoom.diagramStyle}
              role="img"
              aria-label={t('mermaidDiagram')}
              dangerouslySetInnerHTML={{ __html: svg }}
            />
          </div>
        </div>
      </div>
    </AppOverlay>,
    document.body,
  );
}
