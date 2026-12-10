'use client';

import { useState } from 'react';
import { useTranslations } from 'next-intl';
import { CircleAlert, CircleCheck, Globe, Link2 } from 'lucide-react';
import type { DotActivity, DotLink } from '@/lib/dots/types';
import styles from './dots.module.css';

function hostOf(url: string): string {
  try { return new URL(url).hostname.replace(/^www\./, ''); } catch { return url; }
}

/**
 * Work the dot did in its cloud browser. These messages carry no text, so
 * before this card Cortex showed nothing at all for them.
 */
export function DotsActivityCard({ activity }: { activity: DotActivity }) {
  const t = useTranslations('dots');
  const running = activity.status === 'running';
  const StatusIcon = activity.status === 'failed' ? CircleAlert : CircleCheck;
  const statusText = running ? t('activityRunning') : activity.status === 'failed' ? t('activityFailed') : t('activityDone');
  return (
    <div className={`${styles.activity}${running ? ` ${styles.activityRunning}` : ''}`} data-status={activity.status}>
      <span className={styles.activityIcon} aria-hidden="true"><Globe size={14} strokeWidth={2.2} /></span>
      <span className={styles.activityBody}>
        <span className={styles.activityTitle}>{activity.title}</span>
        <span className={styles.activityStatus}>
          {running
            ? <span className={styles.activityPulse} aria-hidden="true" />
            : <StatusIcon size={11} strokeWidth={2.4} aria-hidden="true" />}
          {activity.summary && !running ? activity.summary : statusText}
        </span>
      </span>
    </div>
  );
}

/** A link shared in the room. Opens like any chat link (Cortex's browser). */
export function DotsLinkCard({ link }: { link: DotLink }) {
  const [thumbFailed, setThumbFailed] = useState(false);
  const host = hostOf(link.url);
  const showThumb = !!link.thumbnailUrl && !thumbFailed;
  return (
    <a className={styles.linkCard} href={link.url} target="_blank" rel="noopener noreferrer" title={link.url}>
      {showThumb ? (
        // eslint-disable-next-line @next/next/no-img-element -- remote preview of arbitrary hosts; next/image needs a fixed allowlist
        <img
          className={styles.linkThumb}
          src={link.thumbnailUrl!}
          alt=""
          loading="lazy"
          referrerPolicy="no-referrer"
          onError={() => setThumbFailed(true)}
        />
      ) : (
        <span className={styles.linkIcon} aria-hidden="true"><Link2 size={15} strokeWidth={2.2} /></span>
      )}
      <span className={styles.linkText}>
        <span className={styles.linkTitle}>{link.title ?? host}</span>
        {link.description ? <span className={styles.linkDescription}>{link.description}</span> : null}
        <span className={styles.linkHost}>{host}</span>
      </span>
    </a>
  );
}
