'use client';

import { useState } from 'react';
import { useTranslations } from 'next-intl';
import { FolderOpen, Workflow } from 'lucide-react';
import { MAX_REFLEX_WORKSPACE_NAME, type ReflexWorkspaceProvider } from '@/lib/reflex-workspace/roles';
import { OPEN_SESSION_EVENT } from '../session-workspace/hooks/useTaskNotificationActivation';
import { REFLEX_WORKSPACES_CHANGED_EVENT } from './useReflexRoles';
import styles from './reflex-workspace.module.css';

const PROVIDER_LABELS: Record<ReflexWorkspaceProvider, string> = { claude: 'Claude', codex: 'Codex', local: 'Local' };

/**
 * "Set up workspace" for Cortex Reflex: asks for a name, then the server creates
 * a "reflex <name>" folder with its Settings, Stimulus and Action sessions.
 */
export function ReflexWorkspaceButton({ providers }: { providers: readonly ReflexWorkspaceProvider[] }) {
  const ui = useTranslations('interfaceLabels');
  const t = useTranslations('reflexWorkspace');
  const [open, setOpen] = useState(false);
  const [name, setName] = useState('');
  const [chosen, setChosen] = useState<ReflexWorkspaceProvider | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [created, setCreated] = useState<string | null>(null);
  const [folder, setFolder] = useState<string | null>(null);

  const provider = chosen && providers.includes(chosen) ? chosen : providers[0] ?? null;

  const chooseFolder = async () => {
    try {
      const picked = await window.claudeSessions?.pickDirectory?.('create');
      if (picked) setFolder(picked);
    } catch {
      // The native picker failed; keep the current folder.
    }
  };

  const submit = async () => {
    if (!provider || !folder || busy) return;
    setBusy(true);
    setError(null);
    setCreated(null);
    try {
      const response = await fetch('/api/reflex-workspace', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ provider, name, folder }),
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(typeof data.error === 'string' && data.error ? data.error : t('errorFallback'));
      setCreated(String(data.workspace?.name ?? name));
      setName('');
      setOpen(false);
      window.dispatchEvent(new Event(REFLEX_WORKSPACES_CHANGED_EVENT));
      const settings = data.workspace?.sessions?.settings;
      if (settings) {
        window.dispatchEvent(new CustomEvent(OPEN_SESSION_EVENT, {
          detail: { provider: data.workspace.provider, slug: settings.slug, sessionId: settings.sessionId, title: ui('settings') },
        }));
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : t('errorFallback'));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className={styles.root}>
      <button
        type="button"
        className={styles.trigger}
        onClick={() => setOpen((value) => !value)}
        aria-expanded={open}
        disabled={!provider}
        title={provider ? undefined : t('enableFirst')}
      >
        <Workflow size={13} strokeWidth={2.3} aria-hidden="true" />
        {t('setup')}
      </button>
      {!provider && <div className={styles.warning} role="status">{t('enableFirst')}</div>}
      {open && provider && (
        <form className={styles.form} onSubmit={(event) => { event.preventDefault(); void submit(); }}>
          <input
            id="reflex-workspace-name"
            className={styles.input}
            value={name}
            maxLength={MAX_REFLEX_WORKSPACE_NAME}
            placeholder={t('namePlaceholder')}
            aria-label={t('nameLabel')}
            disabled={busy}
            autoFocus
            onChange={(event) => setName(event.target.value)}
          />
          {providers.length > 1 && (
            <select className={styles.input} value={provider} disabled={busy} onChange={(event) => setChosen(event.target.value as ReflexWorkspaceProvider)} aria-label={t('providerLabel')}>
              {providers.map((item) => <option key={item} value={item}>{PROVIDER_LABELS[item]}</option>)}
            </select>
          )}
          <button
            type="button"
            className={`${styles.folderButton}${folder ? '' : ` ${styles.folderEmpty}`}`}
            disabled={busy || !window.claudeSessions?.pickDirectory}
            title={folder ?? undefined}
            onClick={() => void chooseFolder()}
          >
            <FolderOpen size={13} strokeWidth={2.2} aria-hidden="true" />
            <span className={styles.folderText}>{folder ?? t('folderChoose')}</span>
          </button>
          <div className={styles.actions}>
            <button type="button" className={styles.secondary} disabled={busy} onClick={() => setOpen(false)}>{t('cancel')}</button>
            <button type="submit" className={styles.primary} disabled={busy || !name.trim() || !folder}>
              {busy ? t('creating') : t('create')}
            </button>
          </div>
          {busy && <div className={styles.hint}>{t('creatingHint')}</div>}
        </form>
      )}
      {error && <div className="bot-error" role="alert">{error}</div>}
      {created && !error && <div className={styles.hint}>{t('created', { name: created })}</div>}
    </div>
  );
}
