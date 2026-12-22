'use client';

import { useEffect, useRef } from 'react';
import { useTranslations } from 'next-intl';
import { AppOverlay } from '../NativeViewOcclusion';
import styles from './project-directory-choice.module.css';

export function ProjectDirectoryChoiceDialog({ projectLabel, candidates, onChoose, onClose }: {
  readonly projectLabel: string;
  readonly candidates: readonly string[];
  readonly onChoose: (cwd: string) => void;
  readonly onClose: () => void;
}) {
  const t = useTranslations('sessionWorkspace');
  const first = useRef<HTMLButtonElement>(null);
  useEffect(() => { first.current?.focus(); }, []);
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => { if (event.key === 'Escape') onClose(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  return <AppOverlay className={styles.backdrop} role="presentation" onMouseDown={(event) => {
    if (event.target === event.currentTarget) onClose();
  }}>
    <section className={styles.dialog} role="dialog" aria-modal="true" aria-labelledby="project-directory-choice-title">
      <header>
        <div>
          <h2 id="project-directory-choice-title">{t('newSessionInThis')}</h2>
          <p>{projectLabel}</p>
        </div>
        <button type="button" onClick={onClose} aria-label={t('close')}>×</button>
      </header>
      <p className={styles.note}>{t('openWithChooseFolder')}</p>
      <div className={styles.choices}>
        {candidates.map((cwd, index) => <button
          ref={index === 0 ? first : undefined}
          type="button"
          className={styles.choice}
          key={cwd}
          title={cwd}
          onClick={() => onChoose(cwd)}
        >{cwd}</button>)}
      </div>
      <footer><button type="button" onClick={onClose}>{t('cancel')}</button></footer>
    </section>
  </AppOverlay>;
}
