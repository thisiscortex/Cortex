'use client';

import { useTranslations } from 'next-intl';
import styles from './builder.module.css';

export function BuilderArchitectureResults({ result }: { result: Record<string, unknown> | null }) {
  const t = useTranslations('platformSupport');
  const assets = result?.assets as Record<string, unknown> | undefined;
  const verification = result?.verification as Record<string, unknown> | undefined;
  const arches = ['arm64', 'x64'].filter((arch) => assets?.[`app-${arch}`]);
  if (!arches.length) return null;
  return <div className={styles.cardCopy}>
    {arches.map((arch) => <div key={arch}>
      {arch}: {verification?.[arch] === 'runtime' ? t('runtimeVerified') : t('staticVerified')}
    </div>)}
  </div>;
}
