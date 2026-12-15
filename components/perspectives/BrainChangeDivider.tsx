'use client';

import { useTranslations } from 'next-intl';
import { useEffect, useState } from 'react';
import ClaudeMark from '@/assets/claude-color.svg';
import { CodexMark } from '../BrandMarks';
import type { AssistantBrand } from '../chat/types';
import type { BrainHistoryEvent } from '@/lib/perspectives/history';
import styles from './brain-change-divider.module.css';

export function BrainChangeDivider({ event, brand }: { event: BrainHistoryEvent; brand: AssistantBrand }) {
  const ui = useTranslations('interfaceLabels');
  const url = event.ref && event.avatarFile
    ? `/api/perspectives/${encodeURIComponent(event.ref.id)}/avatar?revision=${event.ref.revision}&avatar=${event.avatarVersion || 0}` : null;
  const [failed, setFailed] = useState(false);
  useEffect(() => setFailed(false), [url]);
  return (
    <div className={styles.divider} data-brain-event-id={event.eventId} role="note">
      <span className={styles.line} aria-hidden="true" />
      <span className={styles.avatar} aria-hidden="true">
        {url && !failed ? <img src={url} width={24} height={24} alt="" onError={() => setFailed(true)} />
          : event.ref ? event.displayName.slice(0, 1).toUpperCase()
          : brand === 'codex' ? <CodexMark size={24} /> : <ClaudeMark width={18} height={18} />}
      </span>
      <span className={styles.copy}>{event.source === 'baseline' ? ui('brainAtStart') : ui('changedTo')}<strong>{event.displayName}</strong>{event.source !== 'baseline' && <span className={styles.detail}> {ui('appliesFromTheNextMessage')}</span>}</span>
      <span className={styles.line} aria-hidden="true" />
    </div>
  );
}
