'use client';

// Builder Pass in a mini app's project bar. Publishing needs a Builder Pass
// (the server refuses without one), so Release is locked until one is active:
// a PASS chip on the bar's corner says it is, and without one a green Activate
// Pass button opens the Builder Pass checkout dialog (see BuilderPassHost).
// `useReleasePass` feeds both pieces from one check.

import { Lock, Rocket, Sparkles } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useBuilderPass } from '../cortex-builder/mini-app/useBuilderPass';
import { ProjectBarButton } from '../session-workspace/project-bar/ProjectSessionBar';
import styles from '../session-workspace/project-bar/projectSessionBar.module.css';

export function useReleasePass() {
  return useBuilderPass();
}

type ReleasePass = ReturnType<typeof useReleasePass>;

/** "PASS" on the bar's corner once the pass is active; nothing otherwise. */
export function PassChip({ pass }: { pass: ReleasePass }) {
  const t = useTranslations('projectBar');
  const { status } = pass;
  if (status?.active !== true) return null;
  return (
    <span className={styles.passChip} title={status.maskedKey ? t('passActiveKey', { key: status.maskedKey }) : t('passActive')}>
      <i aria-hidden="true" />{t('passChip')}
    </span>
  );
}

export function ReleaseButton({ pass, onOpenBuilder, disabled = false }: { pass: ReleasePass; onOpenBuilder: () => void; disabled?: boolean }) {
  const t = useTranslations('projectBar');
  const { status } = pass;
  // Until the pass is known the button stays locked rather than flashing open.
  const checking = status === null;
  const active = status?.active === true;
  const unverified = Boolean(status?.hasKey) && status?.authoritative === false;
  const lockedTitle = checking ? t('passChecking') : unverified ? t('passUnverified') : t('releaseLocked');

  return <>
    <ProjectBarButton
      showLabel
      label={t('release')}
      icon={active ? <Rocket size={14} aria-hidden="true" /> : <i className={styles.lockedIcon}><Rocket size={14} aria-hidden="true" /><Lock aria-hidden="true" /></i>}
      onClick={onOpenBuilder}
      disabled={disabled || !active}
      title={active ? undefined : lockedTitle}
    />
    {checking || active ? null : unverified ? (
      <ProjectBarButton label={t('passRetry')} icon={<Sparkles size={14} aria-hidden="true" />} onClick={() => { void pass.refresh(true); }} />
    ) : (
      <ProjectBarButton
        showLabel
        className={styles.passCta}
        label={t('getPass')}
        icon={<Sparkles size={14} aria-hidden="true" />}
        onClick={pass.buy}
      />
    )}
  </>;
}
