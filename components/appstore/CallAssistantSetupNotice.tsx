'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { useTranslations } from 'next-intl';
import { normalizeCallAssistantSetupStatus, type CallAssistantSetupStatus } from './callAssistantSetupStatus';
import styles from './call-assistant-setup.module.css';

export default function CallAssistantSetupNotice({ installed, busy }: { installed: boolean; busy: boolean }) {
  const t = useTranslations('appstore');
  const [status, setStatus] = useState<CallAssistantSetupStatus | null>(null);
  const [checking, setChecking] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [restartProblem, setRestartProblem] = useState<string | null>(null);
  const [restarting, setRestarting] = useState(false);
  const request = useRef<AbortController | null>(null);
  const alive = useRef(true);

  const check = useCallback(async (fresh = false) => {
    request.current?.abort();
    const controller = new AbortController();
    request.current = controller;
    setChecking(true);
    setError(null);
    setStatus(null);
    setRestartProblem(null);
    try {
      const response = await fetch(`/api/appstore/install?productId=call-assistant${fresh ? '&recheckReboot=1' : ''}`, {
        cache: 'no-store', signal: controller.signal,
      });
      if (!response.ok) throw new Error(t('errCallVerify'));
      const next = normalizeCallAssistantSetupStatus(await response.json());
      if (!controller.signal.aborted) setStatus(next);
    } catch (failure) {
      if (!controller.signal.aborted) {
        setStatus(null);
        setError(failure instanceof Error ? failure.message : t('errCallVerify'));
      }
    } finally {
      if (!controller.signal.aborted) setChecking(false);
    }
  }, [t]);

  useEffect(() => {
    alive.current = true;
    if (installed && !busy) void check();
    return () => { alive.current = false; request.current?.abort(); };
  }, [installed, busy, check]);

  // Cortex's existing no-argument restart bridge remains separate from Windows reboot instructions.
  const restartForCallAssistant = async () => {
    const restart = window.claudeSessions?.callAssistant?.restart;
    if (!restart) { setRestartProblem(t('callQuitReopen')); return; }
    setRestarting(true);
    try {
      const result = await restart();
      if (alive.current) setRestartProblem(result?.reason === 'dev_launcher'
        ? t('callRestartDev')
        : result?.reason === 'windows_packaged'
          ? t('callWinPackaged')
          : t('callQuitReopen'));
    } catch {
      if (alive.current) setRestartProblem(t('callQuitReopen'));
    } finally { if (alive.current) setRestarting(false); }
  };

  if (!installed || busy) return null;
  const reboot = status?.windowsReboot;
  if (!checking && !error && reboot?.status === 'not_required' && !status?.restartMessage) return null;
  return (
    <div className={`appstore-card-desc ${styles.notice}`} role={reboot?.required || error ? 'alert' : 'status'}>
      <strong className={styles.title}>
        {error ? t('callSetupUnavailable') : checking ? t('callCheckingReboot')
          : reboot?.status === 'pending' ? t('callRestartWin')
            : reboot?.status === 'unknown' ? t('callRebootUnknown')
              : reboot?.status === 'verified' ? t('callRebootConfirmed') : t('callRestartCortexReq')}
      </strong>
      <span>{error || reboot?.message || status?.restartMessage}</span>
      {reboot?.message && status?.restartMessage && !reboot.required ? <span>{status.restartMessage}</span> : null}
      {restartProblem && !reboot?.required ? <span>{restartProblem}</span> : null}
      <div className={styles.actions}>
        {reboot?.status !== 'not_required' || error ? (
          <button type="button" className="appstore-btn ghost" disabled={checking} onClick={() => void check(true)}>
            {checking ? t('licenseEntryChecking') : t('callCheckReboot')}
          </button>
        ) : null}
        {status?.restartRequired && !reboot?.required && !error ? (
          <button type="button" className="appstore-btn ghost" disabled={restarting || checking} onClick={() => void restartForCallAssistant()}>
            {restarting ? t('restarting') : t('callRestartCortex')}
          </button>
        ) : null}
      </div>
    </div>
  );
}
