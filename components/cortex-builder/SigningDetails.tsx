'use client';

// The four things Developer ID signing needs, and the buttons that supply
// them. Shown only when the signing chip in the set-up step is opened.
//
// Signing is optional: an unsigned release installs and runs, macOS only asks
// for one extra confirmation the first time it opens. So nothing missing here
// is drawn as an error. Where to get each item lives behind its ⓘ, so the
// checklist reads as four short rows.

import { useTranslations } from 'next-intl';
import { Check, Circle, ExternalLink, RefreshCw, X } from 'lucide-react';
import builder from './builder.module.css';
import { HoverInfo } from './HoverInfo';
import styles from './signing.module.css';
import type { BuilderSigning } from './types';

type SigningFileKind = 'notaryEnv' | 'authKey';

interface SigningDetailsProps {
  signing: BuilderSigning | null;
  onChooseNotaryEnv: () => void;
  onChooseAuthKey: () => void;
  onClear: (kind: SigningFileKind) => void;
  onRecheck: () => void;
  onOpenUrl?: (url: string) => void;
}

const DEVELOPER_PROGRAM_URL = 'https://developer.apple.com/programs/';
const API_KEYS_URL = 'https://appstoreconnect.apple.com/access/integrations/api';

interface SigningCheck {
  name: string;
  ok: boolean;
  detail: string;
  how: string;
  /** Set for the two files Builder stores, which it can therefore remove. */
  clear?: SigningFileKind;
}

export function SigningDetails({ signing, onChooseNotaryEnv, onChooseAuthKey, onClear, onRecheck, onOpenUrl }: SigningDetailsProps) {
  const ui = useTranslations('interfaceLabels');
  const t = useTranslations('cortexBuilder');
  const checks: SigningCheck[] = [
    {
      name: t('certificateName'),
      ok: (signing?.identities.length || 0) > 0,
      detail: signing?.identities[0] || t('certificateMissing'),
      how: t('certificateHelp'),
    },
    {
      name: 'notary.env',
      ok: signing?.files.notaryEnv === true,
      detail: signing?.files.keyId ? `Key ID ${signing.files.keyId}` : t('notChosen'),
      how: [t('notaryFileHelp'), t('signingCopy')].join(' '),
      clear: 'notaryEnv',
    },
    {
      name: t('signingKeyName'),
      ok: signing?.files.authKey === true,
      detail: signing?.files.authKey ? t('keySaved') : t('notChosen'),
      how: [t('signingKeyHelp'), t('signingCopy')].join(' '),
      clear: 'authKey',
    },
    {
      name: 'Apple notarytool',
      ok: signing?.notarytool === true,
      detail: signing?.notarytool ? 'xcrun notarytool' : t('notaryMissing'),
      how: t('notaryHelp'),
    },
  ];

  const open = (url: string) => {
    if (onOpenUrl) onOpenUrl(url);
    else window.open(url, '_blank', 'noopener');
  };

  return (
    <div className={builder.signingBox}>
      <div className={styles.links}>
        <HoverInfo label={ui('aboutDeveloperIDSigning')}>
          {ui('signingHelp')} </HoverInfo>
        <button type="button" className={styles.link} onClick={() => open(DEVELOPER_PROGRAM_URL)}>
          Apple Developer Program <ExternalLink size={11} aria-hidden />
        </button>
        <button type="button" className={styles.link} onClick={() => open(API_KEYS_URL)}>
          {ui('appStoreConnectKeys')} <ExternalLink size={11} aria-hidden />
        </button>
      </div>
      <ol className={styles.list}>
        {checks.map((item) => (
          <li key={item.name} className={`${styles.item}${item.ok ? ` ${styles.itemOk}` : ''}`}>
            <span className={styles.mark}>
              {item.ok ? <Check size={13} strokeWidth={3} aria-hidden /> : <Circle size={11} aria-hidden />}
            </span>
            <span className={styles.name}>{item.name}</span>
            <HoverInfo label={ui('howToGetValue', { value: item.name })}>{item.how}</HoverInfo>
            <span className={styles.detail}>{item.detail}</span>
            {item.clear && item.ok ? (
              <button
                type="button"
                className={styles.clear}
                aria-label={ui('removeValue', { value: item.name })}
                title={ui('removeValue', { value: item.name })}
                onClick={() => onClear(item.clear!)}
              >
                <X size={13} aria-hidden />
              </button>
            ) : null}
          </li>
        ))}
      </ol>
      <div className={builder.row}>
        <button type="button" className={builder.button} onClick={onChooseNotaryEnv}>
          {signing?.files.notaryEnv ? ui('changeNotaryEnv') : ui('chooseNotaryEnv')}
        </button>
        <button type="button" className={builder.button} onClick={onChooseAuthKey}>
          {signing?.files.authKey ? ui('changeSigningKey') : ui('pickSigningKey')}
        </button>
        <button type="button" className={`${builder.button} ${builder.ghost}`} onClick={onRecheck} aria-label={ui('reCheckSigning')} title={ui('reCheck')}>
          <RefreshCw size={14} aria-hidden />
        </button>
      </div>
    </div>
  );
}
