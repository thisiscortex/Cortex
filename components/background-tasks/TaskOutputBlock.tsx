'use client';

import { useTranslations } from 'next-intl';
import type { TaskOutputState } from './useTaskOutput';
import styles from './background-tasks.module.css';

// Claude Code appends `[exited with code N]` or `[killed]` to the output file.
const EXIT_TRAILER_RE = /\n*(\[(?:exited with code -?\d+|killed)\])\s*$/;

/** The output tail: a skeleton while loading, then the text and its exit line. */
export function TaskOutputBlock({ state }: { state: TaskOutputState }) {
  const t = useTranslations('backgroundTasks');
  if (state.kind === 'loading') {
    return <div className={styles.outputSkeleton} role="status" aria-label={t('loadingOutput')}>
      <span /><span /><span />
    </div>;
  }
  if (state.kind === 'missing') return <p className={styles.outputNote}>{t('outputUnavailable')}</p>;

  const raw = state.output.text.trimEnd();
  const trailer = raw.match(EXIT_TRAILER_RE);
  const body = trailer ? raw.slice(0, trailer.index).trimEnd() : raw;
  return <div className={styles.outputWrap}>
    {state.output.truncated && <p className={styles.outputNote}>{t('outputTruncated')}</p>}
    <pre className={styles.output}>
      {body || <span className={styles.outputEmpty}>{t('noOutput')}</span>}
      {trailer && <span className={styles.outputTrailer}>{`\n${trailer[1]}`}</span>}
    </pre>
  </div>;
}
