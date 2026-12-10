'use client';

import { useCallback, useEffect, useState } from 'react';
import { useTranslations } from 'next-intl';
import ContactBlacklist from './ContactBlacklist';
import styles from './contact-blacklist.module.css';

type Platform = 'whatsapp' | 'telegram';
type ReplyMode = 'all' | 'only';

const MODE_KEY = { whatsapp: 'whatsappReplyMode', telegram: 'telegramReplyMode' } as const;

/**
 * Who the auto-reply answers: everyone (the default) or only a list of numbers.
 * Owns its own load/save through `/api/settings`; the worker re-reads the mode
 * on every incoming message, so a change applies to the next one.
 */
export default function ReplyAudience({ platform, accountId }: { platform: Platform; accountId?: string }) {
  const t = useTranslations('contactBlacklist');
  const key = MODE_KEY[platform];
  const [mode, setMode] = useState<ReplyMode>('all');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const response = await fetch(platform === 'whatsapp'
        ? `/api/bot?accountId=${encodeURIComponent(accountId || 'legacy-default')}`
        : '/api/settings', { cache: 'no-store' });
      if (!response.ok) return;
      const body = await response.json();
      const settings = platform === 'whatsapp' ? body.settings : body;
      setMode(platform === 'whatsapp' ? settings?.replyMode === 'only' ? 'only' : 'all' : settings[key] === 'only' ? 'only' : 'all');
    } catch { /* keep what is shown */ }
  }, [accountId, key, platform]);

  useEffect(() => {
    void load();
    window.addEventListener('focus', load);
    return () => window.removeEventListener('focus', load);
  }, [load]);

  const choose = async (next: ReplyMode) => {
    if (next === mode || busy) return;
    setBusy(true);
    setError(null);
    try {
      const response = await fetch(platform === 'whatsapp' ? '/api/bot' : '/api/settings', {
        method: platform === 'whatsapp' ? 'POST' : 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(platform === 'whatsapp'
          ? { action: 'update_settings', accountId: accountId || 'legacy-default', replyMode: next }
          : { [key]: next }),
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(typeof data.error === 'string' && data.error ? data.error : t('errorFallback'));
      setMode(next);
    } catch (err) {
      setError(err instanceof Error ? err.message : t('errorFallback'));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className={styles.root}>
      <span className={styles.label}>{t('audienceTitle')}</span>
      <div className={styles.modes} role="radiogroup" aria-label={t('audienceTitle')}>
        {(['all', 'only'] as const).map((value) => (
          <label key={value} className={styles.mode}>
            <input
              type="radio"
              name={`reply-mode-${platform}`}
              checked={mode === value}
              disabled={busy}
              onChange={() => void choose(value)}
            />
            <span>{t(value === 'all' ? 'modeAll' : 'modeOnly')}</span>
          </label>
        ))}
      </div>
      {mode === 'only' ? <ContactBlacklist platform={platform} kind="allowlist" accountId={accountId} /> : null}
      {error ? <div className="bot-error" role="alert">{error}</div> : null}
    </div>
  );
}
