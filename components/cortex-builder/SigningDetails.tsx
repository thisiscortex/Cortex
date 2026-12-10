'use client';

// The four things Developer ID signing needs, and the buttons that supply
// them. Shown only when the signing chip in the set-up step is opened.
//
// Signing is optional: an unsigned release installs and runs, macOS only asks
// for one extra confirmation the first time it opens. So nothing missing here
// is drawn as an error. Where to get each item lives behind its ⓘ, so the
// checklist reads as four short rows.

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
const PRIVATE_COPY = 'Builder keeps its own private copy and never uploads or displays it; removing it here leaves your original file untouched.';

interface SigningCheck {
  name: string;
  ok: boolean;
  detail: string;
  how: string;
  /** Set for the two files Builder stores, which it can therefore remove. */
  clear?: SigningFileKind;
}

export function SigningDetails({ signing, onChooseNotaryEnv, onChooseAuthKey, onClear, onRecheck, onOpenUrl }: SigningDetailsProps) {
  const checks: SigningCheck[] = [
    {
      name: 'Developer ID certificate',
      ok: (signing?.identities.length || 0) > 0,
      detail: signing?.identities[0] || 'not in your Keychain yet',
      how: 'Xcode → Settings → Accounts → your team → Manage Certificates → + → Developer ID Application. It lands in your Keychain; then press re-check. Builder only reads it from the Keychain: to stop using it, turn signing off, or delete it in Keychain Access.',
    },
    {
      name: 'notary.env',
      ok: signing?.files.notaryEnv === true,
      detail: signing?.files.keyId ? `Key ID ${signing.files.keyId}` : 'not chosen',
      how: `A text file with two lines: NOTARY_KEY_ID=<Key ID> and NOTARY_ISSUER_ID=<Issuer ID>, both shown on the App Store Connect Keys page. ${PRIVATE_COPY}`,
      clear: 'notaryEnv',
    },
    {
      name: 'API key (.p8)',
      ok: signing?.files.authKey === true,
      detail: signing?.files.authKey ? 'saved by Builder' : 'not chosen',
      how: `App Store Connect → Users and Access → Integrations → Team Keys → +, role Developer. Download the AuthKey_….p8 (Apple lets you download it only once). ${PRIVATE_COPY}`,
      clear: 'authKey',
    },
    {
      name: 'Apple notarytool',
      ok: signing?.notarytool === true,
      detail: signing?.notarytool ? 'xcrun notarytool' : 'not found',
      how: 'Comes with Xcode or its command line tools: run xcode-select --install.',
    },
  ];

  const open = (url: string) => {
    if (onOpenUrl) onOpenUrl(url);
    else window.open(url, '_blank', 'noopener');
  };

  return (
    <div className={builder.signingBox}>
      <div className={styles.links}>
        <HoverInfo label="About Developer ID signing">
          Optional. Without signing the release still installs and works; macOS only asks for an extra confirmation
          the first time it opens (right-click the app → Open). Signing needs a paid Apple Developer account.
        </HoverInfo>
        <button type="button" className={styles.link} onClick={() => open(DEVELOPER_PROGRAM_URL)}>
          Apple Developer Program <ExternalLink size={11} aria-hidden />
        </button>
        <button type="button" className={styles.link} onClick={() => open(API_KEYS_URL)}>
          App Store Connect keys <ExternalLink size={11} aria-hidden />
        </button>
      </div>
      <ol className={styles.list}>
        {checks.map((item) => (
          <li key={item.name} className={`${styles.item}${item.ok ? ` ${styles.itemOk}` : ''}`}>
            <span className={styles.mark}>
              {item.ok ? <Check size={13} strokeWidth={3} aria-hidden /> : <Circle size={11} aria-hidden />}
            </span>
            <span className={styles.name}>{item.name}</span>
            <HoverInfo label={`How to get ${item.name}`}>{item.how}</HoverInfo>
            <span className={styles.detail}>{item.detail}</span>
            {item.clear && item.ok ? (
              <button
                type="button"
                className={styles.clear}
                aria-label={`Remove ${item.name}`}
                title={`Remove ${item.name}`}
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
          {signing?.files.notaryEnv ? 'Change notary.env' : 'Choose notary.env'}
        </button>
        <button type="button" className={builder.button} onClick={onChooseAuthKey}>
          {signing?.files.authKey ? 'Change API key (.p8)' : 'Choose API key (.p8)'}
        </button>
        <button type="button" className={`${builder.button} ${builder.ghost}`} onClick={onRecheck} aria-label="Re-check signing" title="Re-check">
          <RefreshCw size={14} aria-hidden />
        </button>
      </div>
    </div>
  );
}
