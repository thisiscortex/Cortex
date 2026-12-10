'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { normalizeCallAssistantSetupStatus, type CallAssistantSetupStatus } from './callAssistantSetupStatus';
import styles from './call-assistant-setup.module.css';

export default function CallAssistantSetupNotice({ installed, busy }: { installed: boolean; busy: boolean }) {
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
      if (!response.ok) throw new Error('Could not verify Call Assistant setup.');
      const next = normalizeCallAssistantSetupStatus(await response.json());
      if (!controller.signal.aborted) setStatus(next);
    } catch (failure) {
      if (!controller.signal.aborted) {
        setStatus(null);
        setError(failure instanceof Error ? failure.message : 'Could not verify Call Assistant setup.');
      }
    } finally {
      if (!controller.signal.aborted) setChecking(false);
    }
  }, []);

  useEffect(() => {
    alive.current = true;
    if (installed && !busy) void check();
    return () => { alive.current = false; request.current?.abort(); };
  }, [installed, busy, check]);

  // Cortex's existing no-argument restart bridge remains separate from Windows reboot instructions.
  const restartForCallAssistant = async () => {
    const restart = window.claudeSessions?.callAssistant?.restart;
    if (!restart) { setRestartProblem('Quit and reopen Cortex to finish enabling calling.'); return; }
    setRestarting(true);
    try {
      const result = await restart();
      if (alive.current) setRestartProblem(result?.reason === 'dev_launcher'
        ? 'Restart the development launcher to finish enabling calling.'
        : result?.reason === 'windows_packaged'
          ? 'Packaged Windows calling remains disabled until the signed Phone Link audio route is certified.'
          : 'Quit and reopen Cortex to finish enabling calling.');
    } catch {
      if (alive.current) setRestartProblem('Quit and reopen Cortex to finish enabling calling.');
    } finally { if (alive.current) setRestarting(false); }
  };

  if (!installed || busy) return null;
  const reboot = status?.windowsReboot;
  if (!checking && !error && reboot?.status === 'not_required' && !status?.restartMessage) return null;
  return (
    <div className={`appstore-card-desc ${styles.notice}`} role={reboot?.required || error ? 'alert' : 'status'}>
      <strong className={styles.title}>
        {error ? 'Setup status unavailable' : checking ? 'Checking reboot status…'
          : reboot?.status === 'pending' ? 'Restart Windows required'
            : reboot?.status === 'unknown' ? 'Windows reboot could not be verified'
              : reboot?.status === 'verified' ? 'Windows reboot confirmed' : 'Restart Cortex required'}
      </strong>
      <span>{error || reboot?.message || status?.restartMessage}</span>
      {reboot?.message && status?.restartMessage && !reboot.required ? <span>{status.restartMessage}</span> : null}
      {restartProblem && !reboot?.required ? <span>{restartProblem}</span> : null}
      <div className={styles.actions}>
        {reboot?.status !== 'not_required' || error ? (
          <button type="button" className="appstore-btn ghost" disabled={checking} onClick={() => void check(true)}>
            {checking ? 'Checking…' : 'Check reboot status'}
          </button>
        ) : null}
        {status?.restartRequired && !reboot?.required && !error ? (
          <button type="button" className="appstore-btn ghost" disabled={restarting || checking} onClick={() => void restartForCallAssistant()}>
            {restarting ? 'Restarting…' : 'Restart Cortex'}
          </button>
        ) : null}
      </div>
    </div>
  );
}
