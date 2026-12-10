'use client';

// "What this release builds": one card per platform, each a single short line
// with a real on/off switch; the long explanation of each option is its
// tooltip. The DMG installer and Developer ID signing both belong to the macOS
// build, so they are sub-rows inside the macOS card rather than cards of their
// own; signing's setup checklist opens inside that card from its status button.
// A Windows PC builds Windows itself and can add macOS on GitHub Actions.

import { useState, type ReactNode } from 'react';
import { Apple, ChevronDown, CornerDownRight, Lock, Package, ShieldCheck, ShieldOff, Store } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { ActionsUsageMeter } from './ActionsUsageMeter';
import { MacArchPicker } from './MacArchPicker';
import { WindowsMark } from './releaseParts';
import { SigningDetails } from './SigningDetails';
import styles from './studio.module.css';
import type { BuilderMacArch, BuilderSigning } from './types';

export interface BuildToggle {
  supported: boolean;
  on: boolean;
  set: (on: boolean) => void;
}

export interface SigningControl {
  supported: boolean;
  state: BuilderSigning | null;
  on: boolean;
  choose: (on: boolean) => void;
  onChooseNotaryEnv: () => void;
  onChooseAuthKey: () => void;
  onClear: (kind: 'notaryEnv' | 'authKey') => void;
  onRecheck: () => void;
  onOpenUrl?: (url: string) => void;
}

export interface MacArchControl {
  /** The target can build Apple Silicon or Intel on its own. */
  supported: boolean;
  value: BuilderMacArch;
  set: (value: BuilderMacArch) => void;
}

interface BuildOptionsProps {
  windowsHost: boolean;
  /** CPU architectures the macOS build covers for this target. */
  macArchs: string;
  arch: MacArchControl;
  /** `locked`: always built (a mini app's DMG is its installer), shown without a switch. */
  dmg: BuildToggle & { locked?: boolean };
  windows: BuildToggle & { repo: string | null; /** Replaces the default one-line hint and tooltip (a mini app builds a different installer). */ hint?: string; info?: string };
  /** Windows host only: macOS apps on GitHub Actions. */
  macos: BuildToggle;
  signing: SigningControl;
  /** A mini app's extra assets for the Cortex App Store. */
  store?: BuildToggle & { title: string; hint: string; info: string };
}

function Switch({ on }: { on: boolean }) {
  return <span className={`${styles.switch}${on ? ` ${styles.switchOn}` : ''}`} aria-hidden><span /></span>;
}

/** One line of a card: icon, title, short hint, and a switch or a badge.
 *  `info` is the full explanation, shown as the row's tooltip. */
function Row({ icon, title, hint, info, on, sub = false, onToggle, trailing }: {
  icon: ReactNode;
  title: string;
  hint: string;
  info?: string;
  on: boolean;
  sub?: boolean;
  onToggle?: () => void;
  trailing?: ReactNode;
}) {
  const className = `${styles.optMain}${sub ? ` ${styles.optSub}` : ''}`;
  const body = (
    <>
      {sub ? <CornerDownRight size={14} className={styles.optBranch} aria-hidden /> : null}
      <span className={styles.optIcon}>{icon}</span>
      <span className={styles.optBody}>
        <span className={styles.optTitle}>{title}</span>
        <span className={styles.optHint}>{hint}</span>
      </span>
      {trailing ?? (onToggle ? <Switch on={on} /> : null)}
    </>
  );
  return onToggle ? (
    <button type="button" role="switch" aria-checked={on} className={className} title={info} onClick={onToggle}>{body}</button>
  ) : (
    <div className={className} title={info}>{body}</div>
  );
}

export function BuildOptions({ windowsHost, macArchs, arch, dmg, windows, macos, signing, store }: BuildOptionsProps) {
  const t = useTranslations('cortexBuilder');
  const [signingOpen, setSigningOpen] = useState(false);
  const state = signing.state;
  const checks = state ? [state.identities.length > 0, state.files.notaryEnv, state.files.authKey, state.notarytool] : [];
  const ready = state?.ready === true;
  const always = <span className={styles.alwaysBadge}><Lock size={11} aria-hidden /> {t('buildAlways')}</span>;
  const setupButton = (
    <button
      type="button"
      className={`${styles.chip} ${styles.chipButton}`}
      aria-expanded={signingOpen}
      onClick={() => setSigningOpen((value) => !value)}
    >
      {ready
        ? t('signSetup', { done: checks.filter(Boolean).length, total: checks.length || 4 })
        : t('signSetupOptional', { done: checks.filter(Boolean).length, total: checks.length || 4 })}
      <ChevronDown size={12} aria-hidden style={{ transform: signingOpen ? 'rotate(180deg)' : undefined }} />
    </button>
  );

  return (
    <>
      <div className={styles.label}>{t('buildsLabel')}</div>
      <div className={styles.optList}>
        {/* The main platform, with its add-ons (DMG, signing) inside the same card. */}
        <div className={`${styles.optCard} ${styles.optCardOn}`}>
          {windowsHost ? (
            <Row
              icon={<WindowsMark size={16} />}
              title={t('buildWinTitle')}
              hint={windows.supported && windows.on ? t('buildWinCloudHint') : t('buildWinLocalHint')}
              on
              trailing={always}
            />
          ) : (
            <>
              <Row icon={<Apple size={16} aria-hidden />} title={t('buildMacTitle')} hint={t('buildMacHint', { archs: macArchs })} on trailing={always} />
              {arch.supported ? (
                <div className={styles.optExtra}><MacArchPicker value={arch.value} onChange={arch.set} /></div>
              ) : null}
            </>
          )}
          {!windowsHost && dmg.supported ? (
            <Row
              sub
              icon={<Package size={14} aria-hidden />}
              title={t('buildDmgTitle')}
              hint={t('buildDmgHint')}
              info={t('buildDmgInfo')}
              on={dmg.on}
              onToggle={dmg.locked ? undefined : () => dmg.set(!dmg.on)}
              trailing={dmg.locked ? always : undefined}
            />
          ) : null}
          {!windowsHost && signing.supported ? (
            <>
              <Row
                sub
                icon={signing.on ? <ShieldCheck size={14} aria-hidden /> : <ShieldOff size={14} aria-hidden />}
                title={t('signTitle')}
                hint={ready && signing.on ? t('signHintOn') : ready ? t('signHintOff') : t('signHintOptional')}
                info={ready ? undefined : t('signInfoMissing', { missing: state?.missing.join(', ') || '…' })}
                on={ready && signing.on}
                onToggle={ready ? () => signing.choose(!signing.on) : undefined}
                trailing={ready ? undefined : setupButton}
              />
              {ready ? <div className={styles.optLinkRow}>{setupButton}</div> : null}
              {signingOpen ? (
                <div className={styles.optExtra}>
                  <SigningDetails
                    signing={state}
                    onChooseNotaryEnv={signing.onChooseNotaryEnv}
                    onChooseAuthKey={signing.onChooseAuthKey}
                    onClear={signing.onClear}
                    onRecheck={signing.onRecheck}
                    onOpenUrl={signing.onOpenUrl}
                  />
                </div>
              ) : null}
            </>
          ) : null}
        </div>

        {windows.supported ? (
          <div className={`${styles.optCard}${windows.on ? ` ${styles.optCardOn}` : ''}`}>
            <Row
              icon={<WindowsMark size={16} />}
              title={windowsHost ? t('buildWinCloudTitle') : t('buildWinTitle')}
              hint={windows.hint ?? (windowsHost ? t('buildWinCloudSwitchHint') : t('buildWinHint'))}
              info={windows.info ?? (windowsHost ? t('buildWinCloudInfo') : t('buildWinInfo'))}
              on={windows.on}
              onToggle={() => windows.set(!windows.on)}
            />
            {windows.on ? <div className={styles.optExtra}><ActionsUsageMeter repo={windows.repo} compact /></div> : null}
          </div>
        ) : null}

        {windowsHost && macos.supported ? (
          <div className={`${styles.optCard}${macos.on ? ` ${styles.optCardOn}` : ''}`}>
            <Row
              icon={<Apple size={16} aria-hidden />}
              title={t('buildMacCloudTitle')}
              hint={t('buildMacCloudHint')}
              info={t('buildMacCloudInfo')}
              on={macos.on}
              onToggle={() => macos.set(!macos.on)}
            />
            {macos.on && !windows.on ? <div className={styles.optExtra}><ActionsUsageMeter repo={windows.repo} compact /></div> : null}
          </div>
        ) : null}

        {store?.supported ? (
          <div className={`${styles.optCard}${store.on ? ` ${styles.optCardOn}` : ''}`}>
            <Row icon={<Store size={16} aria-hidden />} title={store.title} hint={store.hint} info={store.info} on={store.on} onToggle={() => store.set(!store.on)} />
          </div>
        ) : null}

      </div>
    </>
  );
}
