'use client';

import { LoaderCircle, RotateCcw } from 'lucide-react';
import { useTranslations } from 'next-intl';
import type { ProjectPagingState } from './hooks/useSessionCatalog';
import styles from './ProjectSessionPager.module.css';

export function ProjectSessionPager({ collapsed, page, onLoadMore, onRetry }: {
  collapsed: boolean;
  page?: ProjectPagingState;
  onLoadMore?: () => void;
  onRetry?: () => void;
}) {
  const t = useTranslations('sessionWorkspace');
  if (collapsed || !page?.nextCursor) return null;
  if (page.status === 'error') {
    return (
      <div className={styles.error} role="status">
        <span title={page.error ?? undefined}>{page.error || t('loadMoreSessionsError')}</span>
        <button type="button" onClick={onRetry} disabled={!onRetry}>
          <RotateCcw size={12} strokeWidth={2.2} aria-hidden="true" />{t('retryLoadMoreSessions')}
        </button>
      </div>
    );
  }
  const loading = page.status === 'loading';
  return (
    <button className={styles.loadMore} type="button" onClick={onLoadMore} disabled={loading || !onLoadMore}>
      {loading ? <LoaderCircle className={styles.spinner} size={13} strokeWidth={2.2} aria-hidden="true" /> : null}
      {loading ? t('loadingMoreSessions') : t('loadMoreSessions')}
    </button>
  );
}

export default ProjectSessionPager;
