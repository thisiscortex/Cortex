'use client';

import { useState } from 'react';
import type { DotSummary } from '@/lib/dots/types';
import styles from './dots.module.css';

const ACCENTS: Record<string, string> = {
  gray: '#8b8f98', blue: '#3b82f6', green: '#19c37d', red: '#ef4444', orange: '#f97316',
  yellow: '#eab308', purple: '#8b5cf6', pink: '#ec4899', teal: '#14b8a6',
};

export function dotAccent(color: string | null): string {
  return (color && ACCENTS[color]) || ACCENTS.blue;
}

/** The dot's own picture, or its initial on its accent when the signed image is gone. */
export default function DotAvatar({ dot, size, working = false }: { dot: DotSummary; size: number; working?: boolean }) {
  const [broken, setBroken] = useState(false);
  const initial = dot.name.trim().charAt(0).toUpperCase() || '•';
  return (
    <span
      className={`${styles.avatar}${working ? ` ${styles.avatarWorking}` : ''}`}
      style={{ width: size, height: size, ['--dot-accent' as string]: dotAccent(dot.color) }}
      aria-hidden="true"
    >
      {dot.avatarUrl && !broken ? (
        // eslint-disable-next-line @next/next/no-img-element -- signed, short-lived CDN URL; next/image would re-host it
        <img src={dot.avatarUrl} alt="" draggable={false} referrerPolicy="no-referrer" onError={() => setBroken(true)} />
      ) : (
        <span className={styles.avatarInitial} style={{ fontSize: Math.round(size * 0.42) }}>{initial}</span>
      )}
    </span>
  );
}
