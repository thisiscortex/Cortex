'use client';

import { useEffect, useState } from 'react';
import { FolderOpen } from 'lucide-react';
import { useTranslations } from 'next-intl';
import styles from './call-assistant-settings.module.css';

const URL_PATH = '/api/local-concierge/outbound/voice';
const HEADERS = { 'x-cortex-local-concierge-ui': '1' };

interface State {
  voice: 'codex' | 'claude';
  claudeReady: boolean;
  tasks: { folder: string; allowWrite: boolean } | null;
}

/** What a Claude voice call may read and write. The voice itself is chosen in Cortex Settings. */
export default function CallTaskFolderCard() {
  const t = useTranslations('callAssistantSettings');
  const [state, setState] = useState<State | null>(null);
  const [failed, setFailed] = useState(false);

  const request = async (change?: { allowWrite: boolean }) => {
    const response = await fetch(URL_PATH, change
      ? { method: 'POST', headers: { ...HEADERS, 'content-type': 'application/json' }, body: JSON.stringify(change) }
      : { headers: HEADERS, cache: 'no-store' }).catch(() => null);
    setFailed(!response?.ok);
    if (response?.ok) setState(await response.json());
  };
  useEffect(() => { void request(); }, []);

  if (state?.voice !== 'claude') return null;
  return (
    <div className={styles.card}>
      <div className={styles.title}><FolderOpen size={16} aria-hidden="true" />{t('taskFolderTitle')}</div>
      <div className={styles.hint}>{t('taskFolderHint')}</div>
      {state.tasks && (
        <>
          <div className={styles.hint}><code>{state.tasks.folder}</code></div>
          <label className={styles.check}>
            <input type="checkbox" checked={state.tasks.allowWrite}
              onChange={(event) => void request({ allowWrite: event.target.checked })} />
            {' '}{t('taskFolderWrite')}
          </label>
        </>
      )}
      <div className={styles.hint} aria-live="polite">
        {failed ? t('errUpdate') : t(state.claudeReady ? 'voiceClaudeNote' : 'voiceClaudeSignIn')}
      </div>
    </div>
  );
}
