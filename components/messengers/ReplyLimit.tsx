'use client';

import { useCallback, useEffect, useState } from 'react';
import { useTranslations } from 'next-intl';
import {
  DEFAULT_MAX_REPLIES,
  DEFAULT_REPLY_WINDOW_MINUTES,
  isValidReplyLimit,
  normalizeReplyLimit,
  replyLimitBounds,
  type ReplyLimitField,
} from '@/lib/messengers/reply-limit';
import styles from './contact-blacklist.module.css';

type Platform = 'whatsapp' | 'telegram';

const KEYS: Record<Platform, Record<ReplyLimitField, string>> = {
  whatsapp: { maxReplies: 'whatsappMaxReplies', windowMinutes: 'whatsappReplyWindowMinutes' },
  telegram: { maxReplies: 'telegramMaxReplies', windowMinutes: 'telegramReplyWindowMinutes' },
};

type Values = Record<ReplyLimitField, number>;
type Drafts = Record<ReplyLimitField, string>;

const toDrafts = (values: Values): Drafts => ({
  maxReplies: String(values.maxReplies),
  windowMinutes: String(values.windowMinutes),
});

/**
 * The per-contact reply cap: at most N auto-replies to one person in M minutes.
 * Owns its load/save through `/api/settings`; the worker reads the cap on every
 * incoming message, so a change applies to the next one without a restart.
 */
export default function ReplyLimit({ platform, accountId }: { platform: Platform; accountId?: string }) {
  const t = useTranslations('contactBlacklist');
  const keys = KEYS[platform];
  const [saved, setSaved] = useState<Values>({ maxReplies: DEFAULT_MAX_REPLIES, windowMinutes: DEFAULT_REPLY_WINDOW_MINUTES });
  const [drafts, setDrafts] = useState<Drafts>(() => toDrafts(saved));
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
      const values = {
        maxReplies: normalizeReplyLimit('maxReplies', platform === 'whatsapp' ? settings?.maxReplies : settings[keys.maxReplies]),
        windowMinutes: normalizeReplyLimit('windowMinutes', platform === 'whatsapp' ? settings?.replyWindowMinutes : settings[keys.windowMinutes]),
      };
      setSaved(values);
      setDrafts(toDrafts(values));
    } catch { /* keep what is shown */ }
  }, [accountId, keys, platform]);

  useEffect(() => {
    void load();
    window.addEventListener('focus', load);
    return () => window.removeEventListener('focus', load);
  }, [load]);

  const save = async (field: ReplyLimitField) => {
    const value = Number(drafts[field].trim());
    if (value === saved[field] || busy) {
      setDrafts((current) => ({ ...current, [field]: String(saved[field]) }));
      return;
    }
    if (!isValidReplyLimit(field, value)) {
      const { min, max } = replyLimitBounds(field);
      setError(t('limitRange', { min, max }));
      setDrafts((current) => ({ ...current, [field]: String(saved[field]) }));
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const response = await fetch(platform === 'whatsapp' ? '/api/bot' : '/api/settings', {
        method: platform === 'whatsapp' ? 'POST' : 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(platform === 'whatsapp'
          ? { action: 'update_settings', accountId: accountId || 'legacy-default', [field === 'maxReplies' ? 'maxReplies' : 'replyWindowMinutes']: value }
          : { [keys[field]]: value }),
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(typeof data.error === 'string' && data.error ? data.error : t('errorFallback'));
      setSaved((current) => ({ ...current, [field]: value }));
    } catch (err) {
      setError(err instanceof Error ? err.message : t('errorFallback'));
      setDrafts((current) => ({ ...current, [field]: String(saved[field]) }));
    } finally {
      setBusy(false);
    }
  };

  const input = (field: ReplyLimitField, label: string) => {
    const { min, max } = replyLimitBounds(field);
    return (
      <input
        className={`${styles.input} ${styles.limitInput}`}
        type="number"
        inputMode="numeric"
        min={min}
        max={max}
        step={1}
        value={drafts[field]}
        disabled={busy}
        aria-label={label}
        onChange={(event) => setDrafts((current) => ({ ...current, [field]: event.target.value }))}
        onBlur={() => void save(field)}
        onKeyDown={(event) => { if (event.key === 'Enter') event.currentTarget.blur(); }}
      />
    );
  };

  return (
    <div className={styles.root}>
      <div className={styles.limitRow}>
        <span>{t('limitAtMost')}</span>
        {input('maxReplies', t('limitRepliesAria'))}
        <span>{t('limitRepliesPer')}</span>
        {input('windowMinutes', t('limitMinutesAria'))}
        <span>{t('limitMinutes')}</span>
      </div>
      {error ? <div className="bot-error" role="alert">{error}</div> : null}
    </div>
  );
}
