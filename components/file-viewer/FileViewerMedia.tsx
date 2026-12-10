'use client';

import { useEffect, useState } from 'react';
import { useTranslations } from 'next-intl';
import type { FileViewerReadResult } from '@/lib/file-viewer/types';
import type { useImageZoom } from '@/components/media-preview/useImageZoom';
import styles from './file-viewer.module.css';

export function FileViewerMedia({
  page,
  imageZoom,
  pdfZoom,
  onReadyChange,
  onPdfLoad,
}: {
  page: FileViewerReadResult;
  imageZoom: ReturnType<typeof useImageZoom>;
  pdfZoom: number;
  onReadyChange: (ready: boolean) => void;
  onPdfLoad: () => Promise<void>;
}) {
  const t = useTranslations('fileViewer');
  const tZoom = useTranslations('mediaPreview');
  const mediaNoBytes = t('mediaNoBytes');
  const mediaDecodeFailed = t('mediaDecodeFailed');
  const [resource, setResource] = useState<{ page: FileViewerReadResult; url: string } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [imageLoaded, setImageLoaded] = useState(false);
  useEffect(() => {
    setError(null);
    setResource(null);
    setImageLoaded(false);
    onReadyChange(false);
    if (!page.base64) { setError(mediaNoBytes); return; }
    let url: string;
    try {
      const binary = atob(page.base64);
      const bytes = new Uint8Array(binary.length);
      for (let index = 0; index < binary.length; index++) bytes[index] = binary.charCodeAt(index);
      url = URL.createObjectURL(new Blob([bytes], { type: page.mime || 'application/octet-stream' }));
      setResource({ page, url });
    } catch { setError(mediaDecodeFailed); return; }
    return () => URL.revokeObjectURL(url);
  }, [mediaDecodeFailed, mediaNoBytes, onReadyChange, page]);
  const failed = () => { onReadyChange(false); setError(t('formatDisplayFailed')); };
  if (error) return <p role="alert" className={styles.notice}>{error}</p>;
  if (resource?.page !== page) return <div role="status" className={styles.mediaLoading}>
    <span className={styles.spinner} aria-hidden="true" />
    <span>{t('preparingPreview')}</span>
  </div>;
  const url = resource.url;
  if (page.kind === 'image') return <div
    ref={imageZoom.viewportRef}
    className={styles.imageViewport}
    aria-busy={!imageLoaded}
    data-pannable={imageZoom.pannable ? 'true' : 'false'}
    data-dragging={imageZoom.dragging ? 'true' : 'false'}
    {...imageZoom.dragHandlers}
  >
    {!imageLoaded && <div role="status" className={styles.mediaLoading}>
      <span className={styles.spinner} aria-hidden="true" />
      <span>{t('preparingPreview')}</span>
    </div>}
    <div className={`${styles.imageStage}${imageZoom.scaled ? ` ${styles.imageStageScaled}` : ''}`}>
      <img
        ref={imageZoom.imageRef}
        className={styles.image}
        src={url}
        alt={page.name}
        role="button"
        draggable={false}
        tabIndex={0}
        aria-label={imageZoom.zoomPercent <= 100 ? tZoom('doubleClickZoomIn') : tZoom('doubleClickZoomOut')}
        data-zoom={imageZoom.roundedZoom}
        data-zoomed={imageZoom.zoomPercent > 100 ? 'true' : 'false'}
        data-ready={imageLoaded ? 'true' : 'false'}
        style={imageZoom.imageStyle}
        onDoubleClick={imageZoom.onDoubleClick}
        onKeyDown={imageZoom.onKeyDown}
        onLoad={() => { setImageLoaded(true); onReadyChange(true); }}
        onError={failed}
      />
    </div>
  </div>;
  if (page.kind === 'audio') return <audio className={styles.audio} src={url} controls onError={failed} />;
  if (page.kind === 'video') return <video className={styles.video} src={url} controls onError={failed} />;
  // Chromium's native PDF plugin rejects sandboxed iframes. This URL is an
  // owned application/pdf Blob inside the sandboxed, Node-free Electron host.
  return <iframe className={styles.pdf} src={url} title={t('pdfTitle', { name: page.name })} data-pdf-zoom={pdfZoom} onLoad={() => {
    // The document and Chromium's toolbar become ready independently. A slow
    // native zoom probe must not replace an already readable PDF with an error.
    onReadyChange(false);
    void onPdfLoad().then(() => onReadyChange(true), () => undefined);
  }} onError={failed} />;
}
