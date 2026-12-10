'use client';

// Step 1: the GitHub account. Mini apps use the same Builder connection as
// Cortex, so this only shows it, or sends the user to connect it there.

import { ArrowRight, KeyRound, LogOut, UserCheck } from 'lucide-react';
import { useTranslations } from 'next-intl';
import builder from '../builder.module.css';
import studio from '../studio.module.css';
import styles from './miniApp.module.css';

interface MiniAppConnectStepProps {
  account: string | null;
  onConnect: () => void;
  onSwitch: () => void;
  onContinue: () => void;
}

export function MiniAppConnectStep({ account, onConnect, onSwitch, onContinue }: MiniAppConnectStepProps) {
  const t = useTranslations('cortexBuilderMiniApp');
  const tb = useTranslations('cortexBuilder');

  return (
    <section className={builder.section}>
      {account ? (
        <div className={studio.chips}>
          <span className={`${studio.chip} ${studio.chipOk}`}>
            <UserCheck size={13} aria-hidden /> {account}
          </span>
        </div>
      ) : (
        <div className={styles.libraryEmpty}>{t('connectMissing')}</div>
      )}
      <div className={styles.actions}>
        {account ? (
          <button type="button" className={`${builder.button} ${builder.ghost}`} onClick={onSwitch}>
            <LogOut size={14} aria-hidden /> {tb('btnSwitchAccount')}
          </button>
        ) : (
          <button type="button" className={`${builder.button} ${builder.primary}`} onClick={onConnect}>
            <KeyRound size={15} aria-hidden /> {t('btnConnect')}
          </button>
        )}
        <span className={studio.spacer} />
        <button type="button" className={`${builder.button} ${builder.ghost}`} onClick={onContinue}>
          {t('btnNext')} <ArrowRight size={14} aria-hidden />
        </button>
      </div>
    </section>
  );
}
