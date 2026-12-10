'use client';

import { AudioLines, LogIn, MessageSquareText } from 'lucide-react';
import { useEffect, useRef } from 'react';
import { useTranslations } from 'next-intl';
import { AppOverlay } from '../NativeViewOcclusion';
import styles from './sweet-onboarding.module.css';
import type { AgentProvider } from './useAgentLogins';

export type SweetOnboardingDialogStep = 'intro' | 'connect' | 'readyJarvis';

const SIGN_IN_LABEL_KEYS = { claude: 'signInClaude', codex: 'signInCodex' } as const;

export function SweetOnboardingDialog({
  step,
  connectProviders,
  onConnect,
  onJarvis,
  onText,
  onOpenDirect,
  onSkip,
}: {
  step: SweetOnboardingDialogStep;
  /** Providers the connect step offers; Jarvis needs Codex, text accepts either. */
  connectProviders: readonly AgentProvider[];
  onConnect: (provider: AgentProvider) => void;
  onJarvis: () => void;
  onText: () => void;
  onOpenDirect: () => void;
  onSkip: () => void;
}) {
  const t = useTranslations('sweetOnboarding');
  const dialog = useRef<HTMLElement>(null);
  // The host re-renders often; read the latest handler without re-running the
  // focus trap (which would steal focus back to the first button each time).
  const onSkipRef = useRef(onSkip);
  onSkipRef.current = onSkip;
  useEffect(() => {
    const previous = document.activeElement as HTMLElement | null;
    dialog.current?.querySelector<HTMLButtonElement>('button')?.focus();
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') { event.preventDefault(); onSkipRef.current(); return; }
      if (event.key !== 'Tab') return;
      const buttons = Array.from(dialog.current?.querySelectorAll<HTMLButtonElement>('button:not(:disabled)') ?? []);
      if (!buttons.length) return;
      if (event.shiftKey && document.activeElement === buttons[0]) { event.preventDefault(); buttons.at(-1)?.focus(); }
      if (!event.shiftKey && document.activeElement === buttons.at(-1)) { event.preventDefault(); buttons[0]?.focus(); }
    };
    document.addEventListener('keydown', onKey);
    return () => { document.removeEventListener('keydown', onKey); previous?.focus(); };
  }, [step]);

  const intro = step === 'intro';
  const jarvisOnly = connectProviders.length === 1 && connectProviders[0] === 'codex';
  const title = intro ? t('title') : step === 'connect' ? t('connectTitle') : t('readyJarvisTitle');
  const description = intro ? t('description')
    : step === 'connect' ? (jarvisOnly ? t('connectDescriptionJarvis') : t('connectDescriptionText'))
      : t('readyJarvisDescription');
  return (
    <AppOverlay className={styles.backdrop} role="presentation">
      <section ref={dialog} className={styles.dialog} role="dialog" aria-modal="true" aria-labelledby="sweet-onboarding-title" aria-describedby="sweet-onboarding-description">
        <img className={styles.logo} src="/web3-app-icons/sweetwallet.jpeg" alt="" aria-hidden="true" />
        <h2 id="sweet-onboarding-title">{title}</h2>
        <p id="sweet-onboarding-description">{description}</p>
        {step === 'connect' ? (
          <>
            <div className={connectProviders.length > 1 ? styles.choices : styles.single}>
              {connectProviders.map((provider) => (
                <button key={provider} type="button" className={styles.choice} onClick={() => onConnect(provider)}>
                  <LogIn size={16} aria-hidden="true" /> {t(SIGN_IN_LABEL_KEYS[provider])}
                </button>
              ))}
            </div>
            <div className={styles.links}>
              {jarvisOnly ? <button type="button" className={styles.link} onClick={onText}>{t('useTextInstead')}</button> : <span />}
              <button type="button" className={styles.link} onClick={onSkip}>{t('cancel')}</button>
            </div>
          </>
        ) : intro ? (
          <>
            <div className={styles.choices}>
              {/* The Jarvis click is the user gesture Live voice needs for its AudioContext. */}
              <button type="button" className={styles.choice} onClick={onJarvis}>
                <AudioLines size={16} aria-hidden="true" /> {t('jarvis')}
              </button>
              <button type="button" className={styles.choice} onClick={onText}>
                <MessageSquareText size={16} aria-hidden="true" /> {t('text')}
              </button>
            </div>
            <div className={styles.links}>
              <button type="button" className={styles.link} onClick={onOpenDirect}>{t('openDirect')}</button>
              <button type="button" className={styles.link} onClick={onSkip}>{t('skip')}</button>
            </div>
          </>
        ) : (
          <div className={styles.choices}>
            <button type="button" className={styles.choice} onClick={onJarvis}>
              <AudioLines size={16} aria-hidden="true" /> {t('startJarvis')}
            </button>
            <button type="button" className={styles.link} onClick={onSkip}>{t('cancel')}</button>
          </div>
        )}
      </section>
    </AppOverlay>
  );
}
