'use client';

// Under a failure only the app's own code can fix: hands it to the agent in a
// new chat in the app's folder.

import { Wrench } from 'lucide-react';
import { useTranslations } from 'next-intl';
import builder from '../builder.module.css';
import styles from './miniApp.module.css';

export function MiniAppAskFix({ onAsk }: { onAsk: () => void }) {
  const t = useTranslations('cortexBuilderMiniApp');
  return (
    <div className={styles.askFix}>
      <span className={styles.passHint}>{t('fixHint')}</span>
      <button type="button" className={`${builder.button} ${builder.ghost}`} onClick={onAsk}>
        <Wrench size={15} aria-hidden /> {t('btnFixWithAgent')}
      </button>
    </div>
  );
}
