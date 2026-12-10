'use client';

import { useTranslations } from 'next-intl';
import { Smartphone, X } from 'lucide-react';
import type { CodexRemoteControlClient } from '@/lib/codex-remote-control/types';
import styles from './codex-remote-control.module.css';

interface Props {
  clients: CodexRemoteControlClient[];
  busy: boolean;
  onRevoke: (clientId: string) => void;
}

function lastSeenLabel(epochSeconds: number | null, locale: string): string | null {
  if (!epochSeconds) return null;
  return new Date(epochSeconds * 1000).toLocaleString(locale, { dateStyle: 'medium', timeStyle: 'short' });
}

/** Devices paired with this machine's Codex daemon, each removable. */
export default function CodexPairedDevices({ clients, busy, onRevoke }: Props) {
  const t = useTranslations('codexRemoteControl');
  if (clients.length === 0) return <p className={styles.empty}>{t('noDevices')}</p>;
  const locale = typeof navigator === 'undefined' ? 'en' : navigator.language;
  return <ul className={styles.deviceList}>
    {clients.map((client) => {
      const name = client.displayName || client.platform || client.clientId;
      const seen = lastSeenLabel(client.lastSeenAt, locale);
      return <li key={client.clientId} className={styles.device}>
        <Smartphone size={14} strokeWidth={2.2} aria-hidden="true" />
        <div className={styles.deviceText}>
          <span className={styles.deviceName}>{name}</span>
          <span className={styles.deviceMeta}>
            {[client.appVersion ? t('appVersion', { version: client.appVersion }) : null, seen ? t('lastSeen', { time: seen }) : null].filter(Boolean).join(' · ')}
          </span>
        </div>
        <button
          type="button"
          className={styles.revokeButton}
          disabled={busy}
          aria-label={t('revokeDevice', { name })}
          title={t('revokeDevice', { name })}
          onClick={() => { if (window.confirm(t('revokeConfirm', { name }))) onRevoke(client.clientId); }}
        >
          <X size={12} strokeWidth={2.4} aria-hidden="true" />{t('revoke')}
        </button>
      </li>;
    })}
  </ul>;
}
