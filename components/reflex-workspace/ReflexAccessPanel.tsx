'use client';

import { useState } from 'react';
import { useTranslations } from 'next-intl';
import { ShieldCheck } from 'lucide-react';
import styles from './reflex-workspace.module.css';

interface AccessState {
  trustedNumbers: string[];
  publicWorkspaces: string[];
  workspaces: { id: string; name: string; hasPublicFile: boolean }[];
}

/** Who may fire which Reflex: the owner's numbers, and a level per workspace. */
export function ReflexAccessPanel() {
  const t = useTranslations('reflexAccess');
  const [state, setState] = useState<AccessState | null>(null);
  const [numbers, setNumbers] = useState('');
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ text: string; error: boolean } | null>(null);

  const apply = async (request: Promise<Response>) => {
    const response = await request;
    const data = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(typeof data.error === 'string' ? data.error : t('failed'));
    setState(data);
    setNumbers(data.trustedNumbers.join('\n'));
  };

  const run = async (request: () => Promise<Response>, done: string | null) => {
    setBusy(true);
    setMessage(null);
    try {
      await apply(request());
      if (done) setMessage({ text: done, error: false });
    } catch (error) {
      setMessage({ text: error instanceof Error ? error.message : t('failed'), error: true });
    } finally {
      setBusy(false);
    }
  };

  const toggle = () => {
    if (state) setState(null);
    else void run(() => fetch('/api/reflex-workspace/access', { cache: 'no-store' }), null);
  };

  const save = () => run(() => fetch('/api/reflex-workspace/access', {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ trustedNumbers: numbers.split(/[\n,;]/), publicWorkspaces: state?.publicWorkspaces }),
  }), t('saved'));

  const setPublic = (id: string, isPublic: boolean) => setState((current) => current && {
    ...current,
    publicWorkspaces: [...current.publicWorkspaces.filter((item) => item !== id), ...(isPublic ? [id] : [])],
  });

  return (
    <div className={styles.root}>
      <button type="button" className={styles.trigger} onClick={toggle} aria-expanded={!!state} disabled={busy}>
        <ShieldCheck size={13} strokeWidth={2.3} aria-hidden="true" />
        {t('title')}
      </button>
      {state && (
        <form className={styles.form} onSubmit={(event) => { event.preventDefault(); void save(); }}>
          <label className={styles.label} htmlFor="reflex-trusted-numbers">{t('numbers')}</label>
          <textarea
            id="reflex-trusted-numbers"
            className={styles.input}
            rows={3}
            value={numbers}
            placeholder="+1 415 555 0123"
            disabled={busy}
            onChange={(event) => setNumbers(event.target.value)}
          />
          <div className={styles.hint}>{t('numbersHint')}</div>
          {state.workspaces.map((workspace) => (
            <div key={workspace.id}>
            <label className={styles.accessRow}>
              <span className={styles.folderText}>{workspace.name}</span>
              <select
                className={styles.input}
                value={state.publicWorkspaces.includes(workspace.id) ? 'public' : 'trusted'}
                disabled={busy}
                onChange={(event) => setPublic(workspace.id, event.target.value === 'public')}
              >
                <option value="trusted">{t('trusted')}</option>
                <option value="public">{t('public')}</option>
              </select>
            </label>
            {state.publicWorkspaces.includes(workspace.id) && !workspace.hasPublicFile && (
              <div className="bot-error" role="alert">{t('noPublicFile')}</div>
            )}
            </div>
          ))}
          {state.publicWorkspaces.length > 0 && <div className={styles.hint}>{t('publicHelp')}</div>}
          <div className={styles.actions}>
            <button type="submit" className={styles.primary} disabled={busy}>{t('save')}</button>
          </div>
        </form>
      )}
      {message && <div className={message.error ? 'bot-error' : styles.hint} role={message.error ? 'alert' : 'status'}>{message.text}</div>}
    </div>
  );
}
