'use client';

import { useEffect, useState } from 'react';
import type { PerspectiveManifest } from '@/lib/perspectives/types';
import styles from './perspectives.module.css';

type MarkPerspective = Pick<PerspectiveManifest, 'id' | 'name' | 'revision' | 'avatarFile' | 'avatarVersion'>;

export function perspectiveAvatarUrl(perspective: MarkPerspective | null | undefined): string | null {
  return perspective?.avatarFile
    ? `/api/perspectives/${encodeURIComponent(perspective.id)}/avatar?revision=${perspective.revision}&avatar=${perspective.avatarVersion || 0}`
    : null;
}

export function PerspectiveMark({ perspective }: { perspective: MarkPerspective }) {
  const avatarUrl = perspectiveAvatarUrl(perspective);
  const [failed, setFailed] = useState(false);
  useEffect(() => setFailed(false), [avatarUrl]);
  return (
    <span className={styles.monogram} aria-hidden="true">
      {avatarUrl && !failed
        ? <img className={styles.monogramImage} src={avatarUrl} alt="" onError={() => setFailed(true)} />
        : perspective.name.slice(0, 1).toUpperCase()}
    </span>
  );
}
