'use client';

import { useState } from 'react';
import { useTranslations } from 'next-intl';
import { Check, Copy, Smartphone } from 'lucide-react';
import type { IosSimulatorBridge, IosSimulatorSetup } from './types';
import styles from './ios-simulator.module.css';

const COMMANDS: Partial<Record<IosSimulatorSetup['state'], string>> = {
  'select-xcode': 'sudo xcode-select -s /Applications/Xcode.app/Contents/Developer',
  license: 'sudo xcodebuild -license accept',
  'first-launch': 'sudo xcodebuild -runFirstLaunch',
  'no-runtime': 'xcodebuild -downloadPlatform iOS',
};

export function IosSimulatorSetupGuide({ setup, api, busy, onRetry }: {
  setup: IosSimulatorSetup;
  api: Pick<IosSimulatorBridge, 'openXcode'> | undefined;
  busy: boolean;
  onRetry: () => void;
}) {
  const t = useTranslations('iosSimulator.setup');
  const [copied, setCopied] = useState(false);
  const command = COMMANDS[setup.state];

  return (
    <div className={styles.attach}>
      <Smartphone size={36} aria-hidden="true" />
      <strong>{t(`${setup.state}.title`)}</strong>
      <p>{t(`${setup.state}.body`)}</p>
      {setup.state === 'no-xcode' && api?.openXcode ? (
        <button className={styles.primary} type="button" onClick={() => void api.openXcode?.()}>{t('openAppStore')}</button>
      ) : null}
      {command ? (
        <button
          className={styles.command}
          type="button"
          onClick={() => {
            void navigator.clipboard?.writeText(command).then(() => {
              setCopied(true);
              window.setTimeout(() => setCopied(false), 2000);
            }).catch(() => undefined);
          }}
          title={t('copy')}
        >
          <code>{command}</code>
          {copied ? <Check size={14} aria-label={t('copied')} /> : <Copy size={14} aria-label={t('copy')} />}
        </button>
      ) : null}
      <button className={command || setup.state === 'no-xcode' ? styles.secondary : styles.primary} type="button" disabled={busy} onClick={onRetry}>
        {t('retry')}
      </button>
      {setup.detail ? <small title={setup.detail}>{setup.detail}</small> : null}
    </div>
  );
}
