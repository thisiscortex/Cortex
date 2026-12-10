'use client';

import styles from './file-viewer.module.css';
import { withHtmlGestureZoom } from './htmlGestureZoom';

/** Render model-authored HTML without sharing the Cortex origin or any native bridge. */
export function HtmlFilePreview({ html, title, revision }: { html: string; title: string; revision: number }) {
  return (
    <div className={styles.htmlPreviewStage}>
      <iframe
        key={revision}
        className={styles.htmlPreview}
        srcDoc={withHtmlGestureZoom(html)}
        title={title}
        sandbox="allow-scripts"
        referrerPolicy="no-referrer"
      />
    </div>
  );
}
