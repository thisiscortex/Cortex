'use client';

import { useCallback, useEffect, useState } from 'react';
import { useTranslations } from 'next-intl';
import { X } from 'lucide-react';
import styles from './contact-blacklist.module.css';

type Platform = 'whatsapp' | 'telegram';

export type ContactListKind = 'blacklist' | 'allowlist';

const SETTINGS_KEY = {
  blacklist: { whatsapp: 'whatsappBlacklist', telegram: 'telegramBlacklist' },
  allowlist: { whatsapp: 'whatsappAllowlist', telegram: 'telegramAllowlist' },
} as const;

/** "84918548000" reads better as "+84918548000"; Telegram entries are already readable. */
const display = (platform: Platform, entry: string) => (platform === 'whatsapp' ? `+${entry}` : entry);

/**
 * People the auto-reply never answers (`blacklist`) or, when the owner limits
 * replies, the only people it answers (`allowlist`). Owns its own load/save through
 * `/api/settings`; the worker re-reads the list on every incoming message, so a
 * change applies to the next one with no restart.
 */
export default function ContactBlacklist({ platform, kind = 'blacklist', accountId }: { platform: Platform; kind?: ContactListKind; accountId?: string }) {
  const t = useTranslations('contactBlacklist');
  const [entries, setEntries] = useState<string[]>([]);
  const [draft, setDraft] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const key = SETTINGS_KEY[kind][platform];
  const allow = kind === 'allowlist';

  const load = useCallback(async () => {
    try {
      const response = await fetch(platform === 'whatsapp'
        ? `/api/bot?accountId=${encodeURIComponent(accountId || 'legacy-default')}`
        : '/api/settings', { cache: 'no-store' });
      if (!response.ok) return;
      const body = await response.json();
      const value = platform === 'whatsapp' ? body.settings?.[kind] : body[key];
      if (Array.isArray(value)) setEntries(value);
    } catch { /* keep what is shown */ }
  }, [accountId, key, kind, platform]);

  useEffect(() => {
    void load();
    const onFocus = () => void load();
    window.addEventListener('focus', onFocus);
    return () => window.removeEventListener('focus', onFocus);
  }, [load]);

  const save = async (next: string[]): Promise<boolean> => {
    setBusy(true);
    setError(null);
    try {
      const response = await fetch(platform === 'whatsapp' ? '/api/bot' : '/api/settings', {
        method: platform === 'whatsapp' ? 'POST' : 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(platform === 'whatsapp'
          ? { action: 'update_settings', accountId: accountId || 'legacy-default', [kind]: next }
          : { [key]: next }),
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(typeof data.error === 'string' && data.error ? data.error : t('errorFallback'));
      setEntries(platform === 'whatsapp' && Array.isArray(data.settings?.[kind])
        ? data.settings[kind] : Array.isArray(data[key]) ? data[key] : next);
      return true;
    } catch (err) {
      setError(err instanceof Error ? err.message : t('errorFallback'));
      return false;
    } finally {
      setBusy(false);
    }
  };

  const add = async () => {
    const value = draft.trim();
    if (!value || busy) return;
    // The server normalizes (country code, @username, id:), so send the typed text.
    if (await save([...entries, value])) setDraft('');
  };

  return (
    <div className={styles.root}>
      <span className={styles.label}>{t(allow ? 'allowTitle' : 'title')}</span>
      <form className={styles.addRow} onSubmit={(event) => { event.preventDefault(); void add(); }}>
        <input
          className={styles.input}
          value={draft}
          placeholder={t(platform === 'whatsapp' ? 'placeholderWhatsapp' : 'placeholderTelegram')}
          aria-label={t(allow ? 'allowTitle' : 'title')}
          maxLength={64}
          disabled={busy}
          onChange={(event) => setDraft(event.target.value)}
        />
        <button type="submit" className={styles.add} disabled={busy || !draft.trim()}>{t('add')}</button>
      </form>
      {entries.length ? (
        <ul className={styles.list}>
          {entries.map((entry) => (
            <li key={entry} className={styles.chip}>
              <span className={styles.chipText}>{display(platform, entry)}</span>
              <button
                type="button"
                className={styles.remove}
                disabled={busy}
                aria-label={t('remove', { entry: display(platform, entry) })}
                onClick={() => void save(entries.filter((item) => item !== entry))}
              >
                <X size={11} strokeWidth={2.6} aria-hidden="true" />
              </button>
            </li>
          ))}
        </ul>
      ) : (
        <div className={styles.empty}>{t(allow ? 'allowEmpty' : 'empty')}</div>
      )}
      {error ? <div className="bot-error" role="alert">{error}</div> : null}
    </div>
  );
}
