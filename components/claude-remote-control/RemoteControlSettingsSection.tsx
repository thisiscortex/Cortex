'use client';

import { useEffect, useState } from 'react';
import { useTranslations } from 'next-intl';
import { ExternalLink, FolderOpen, MonitorSmartphone } from 'lucide-react';
import { openExternalUrl } from '@/lib/browser-actions';
import type {
  RemoteControlErrorCode,
  RemoteControlPermissionMode,
  RemoteControlPhase,
  RemoteControlSpawnMode,
} from '@/lib/claude-remote-control/types';
import { SegmentedControl } from '../task-notifications/SegmentedControl';
import { SettingSwitch } from '../task-notifications/SettingSwitch';
import { useRemoteControlState } from './useRemoteControlState';
import styles from './remote-control-settings.module.css';

type Tone = 'ok' | 'warn' | 'danger' | 'muted';

const PHASE_TONE: Record<RemoteControlPhase, Tone> = {
  ready: 'ok',
  connecting: 'warn',
  restarting: 'warn',
  awaiting_confirmation: 'warn',
  error: 'danger',
  stopped: 'muted',
};

const PHASE_LABEL: Record<RemoteControlPhase, string> = {
  ready: 'statusReady',
  connecting: 'statusConnecting',
  restarting: 'statusRestarting',
  awaiting_confirmation: 'statusAwaiting',
  error: 'statusError',
  stopped: 'statusOff',
};

const ERROR_HINT: Record<RemoteControlErrorCode, string> = {
  not_logged_in: 'errorNotLoggedIn',
  subscription_required: 'errorSubscription',
  claude_not_installed: 'errorNotInstalled',
  directory_missing: 'errorDirectory',
  pty_unavailable: 'errorPty',
  declined: 'errorDeclined',
  exited: 'errorExited',
};

/** Settings → Claude Remote Control: run `claude remote-control` so claude.ai/code can drive this machine. */
export default function RemoteControlSettingsSection() {
  const t = useTranslations('claudeRemoteControl');
  const { status, busy, error, update, answer, chooseDirectory, canPickDirectory } = useRemoteControlState();
  const [directoryDraft, setDirectoryDraft] = useState('');
  const savedDirectory = status?.config.directory ?? '';
  useEffect(() => { setDirectoryDraft(savedDirectory); }, [savedDirectory]);

  if (!status) return null;
  const { config, phase } = status;
  const tone = PHASE_TONE[phase];

  const pickAndSave = async (enable?: boolean) => {
    const picked = await chooseDirectory();
    if (picked) await update({ directory: picked, ...(enable ? { enabled: true } : {}) });
  };

  const toggle = (enabled: boolean) => {
    if (enabled && !config.directory && canPickDirectory) {
      void pickAndSave(true);
      return;
    }
    void update({ enabled });
  };

  const commitDirectory = () => {
    const value = directoryDraft.trim();
    if (value !== savedDirectory) void update({ directory: value || null });
  };

  return <section className={`about-voice-section ${styles.section}`} aria-label={t('sectionLabel')}>
    <header className={styles.header}>
      <span className={`${styles.headerIcon} ${styles[`tone_${tone}`]}`} aria-hidden="true"><MonitorSmartphone size={16} strokeWidth={2.2} /></span>
      <div className={styles.headerText}>
        <div className="about-voice-title">{t('sectionTitle')}</div>
        <div className="about-voice-note">{t('sectionNote')}</div>
      </div>
      <span role="status" className={`${styles.statusPill} ${styles[`tone_${tone}`]}`}>
        <span className={styles.statusDot} aria-hidden="true" />{t(PHASE_LABEL[phase])}
      </span>
      <SettingSwitch label={t('enable')} checked={config.enabled} disabled={busy} onChange={toggle} />
    </header>

    {phase === 'ready' && status.environmentUrl ? (
      <div className={`${styles.callout} ${styles.tone_ok}`}>
        <p>{t('readyNotice', { label: status.label ?? '', capacity: status.capacity ?? '—' })}</p>
        <button type="button" className={styles.primaryButton} onClick={() => void openExternalUrl(status.environmentUrl!)}>
          <ExternalLink size={12} strokeWidth={2.4} aria-hidden="true" />{t('openClaudeCode')}
        </button>
      </div>
    ) : null}

    {phase === 'awaiting_confirmation' && status.prompt ? (
      <div className={`${styles.callout} ${styles.calloutStacked} ${styles.tone_warn}`} role="alertdialog" aria-label={t('confirmTitle')}>
        <div className={styles.calloutBody}>
          <strong>{t('confirmTitle')}</strong>
          <pre className={styles.promptText}>{status.prompt.join('\n')}</pre>
        </div>
        <div className={styles.calloutActions}>
          <button type="button" className={styles.primaryButton} disabled={busy} onClick={() => void answer(true)}>{t('confirmYes')}</button>
          <button type="button" className={styles.secondaryButton} disabled={busy} onClick={() => void answer(false)}>{t('confirmNo')}</button>
        </div>
      </div>
    ) : null}

    {(phase === 'error' || phase === 'restarting') && status.errorCode ? (
      <div className={`${styles.callout} ${styles[`tone_${phase === 'error' ? 'danger' : 'warn'}`]}`} role="alert">
        <p>
          {t(ERROR_HINT[status.errorCode])}
          {phase === 'restarting' && status.restartAt ? ` ${t('restartingIn', { seconds: Math.max(1, Math.round((status.restartAt - Date.now()) / 1000)) })}` : ''}
        </p>
      </div>
    ) : null}

    <div className={styles.group}>
      <label className={styles.groupTitle} htmlFor="claude-remote-control-directory">{t('directory')}</label>
      <div className={styles.directoryRow}>
        <input
          id="claude-remote-control-directory"
          className={styles.directoryInput}
          value={directoryDraft}
          placeholder={t('directoryPlaceholder')}
          spellCheck={false}
          disabled={busy}
          onChange={(event) => setDirectoryDraft(event.target.value)}
          onBlur={commitDirectory}
          onKeyDown={(event) => { if (event.key === 'Enter') commitDirectory(); }}
        />
        {canPickDirectory ? (
          <button type="button" className={styles.secondaryButton} disabled={busy} onClick={() => void pickAndSave()}>
            <FolderOpen size={12} strokeWidth={2.4} aria-hidden="true" />{t('chooseDirectory')}
          </button>
        ) : null}
      </div>
      <p className={styles.hint}>{t('directoryHint')}</p>
    </div>

    <div className={styles.group}>
      <div className={styles.groupTitle}>{t('spawnMode')}</div>
      <SegmentedControl<RemoteControlSpawnMode>
        label={t('spawnMode')}
        value={config.spawnMode}
        disabled={busy}
        options={[
          { value: 'same-dir', label: t('spawnSameDir') },
          { value: 'worktree', label: t('spawnWorktree') },
        ]}
        onChange={(spawnMode) => void update({ spawnMode })}
      />
      <p className={styles.hint}>{t(config.spawnMode === 'worktree' ? 'spawnWorktreeHint' : 'spawnSameDirHint')}</p>
    </div>

    <div className={styles.group}>
      <div className={styles.groupTitle}>{t('permissionMode')}</div>
      <SegmentedControl<RemoteControlPermissionMode>
        label={t('permissionMode')}
        value={config.permissionMode}
        disabled={busy}
        options={[
          { value: 'default', label: t('permissionDefault') },
          { value: 'acceptEdits', label: t('permissionAcceptEdits') },
          { value: 'plan', label: t('permissionPlan') },
        ]}
        onChange={(permissionMode) => void update({ permissionMode })}
      />
      <p className={styles.hint}>{t('permissionHint')}</p>
    </div>

    {status.log.length > 0 ? (
      <details className={styles.log}>
        <summary>{t('showLog')}</summary>
        <pre>{status.log.slice(-40).join('\n')}</pre>
      </details>
    ) : null}

    {error ? <p role="alert" className={styles.error}>{error}</p> : null}
  </section>;
}
