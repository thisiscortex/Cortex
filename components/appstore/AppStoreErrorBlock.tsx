'use client';
import { useTranslations } from 'next-intl';
import { useEffect, useRef, useState } from 'react';
import { dockerAutostart } from '@/lib/appstore/docker-autostart';
import { reportInstallErrorToLog } from '@/lib/appstore/report-install-error';
import FeatureErrorBlock from '../error-recovery/FeatureErrorBlock';
import { dockerIssue, DockerInstallButton } from '../session-workspace/DockerInstallButton';
import CodexCliLoginCard from '../provider-onboarding/CodexCliLoginCard';

/** OpenCreator (and any app that drives the user's Codex CLI) refuses to install while Codex is signed out. */
export function codexSignedOutIssue(message?: string | null): boolean {
  return typeof message === 'string' && /\bCodex CLI is not signed in\b/.test(message);
}
const ignoreInternalBrowser = async () => {};

interface Props { appId: string; productName: string; message: string; onDockerReady: () => void; onOpenLog: () => void; }
type AutoStart = { state: 'running' } | { state: 'manual'; error: string | null };

export default function AppStoreErrorBlock({ appId, productName, message, onDockerReady, onOpenLog }: Props) {
  const ui = useTranslations('interfaceLabels');
  const issue = dockerIssue(message);
  const [autoStart, setAutoStart] = useState<AutoStart>({ state: 'running' });
  // The wait outlasts renders, and the retry must use the card's current state.
  const onReadyRef = useRef(onDockerReady);
  onReadyRef.current = onDockerReady;
  const statusRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (issue !== 'stopped') return;
    const attempt = dockerAutostart.start(appId);
    if (!attempt) { setAutoStart({ state: 'manual', error: null }); return; }
    setAutoStart({ state: 'running' });
    let current = true;
    attempt.then(
      () => { if (current && dockerAutostart.claimRetry(appId, attempt)) onReadyRef.current(); },
      (error) => {
        const reason = error instanceof Error ? error.message : 'Could not start Docker Desktop';
        reportInstallErrorToLog(appId, `Docker autostart failed: ${reason}`);
        if (current) setAutoStart({ state: 'manual', error: reason });
      },
    );
    return () => { current = false; };
  }, [appId, issue, message]);

  // The popup opens at its top, and this line is the only sign anything is happening.
  const starting = issue === 'stopped' && autoStart.state === 'running';
  // Next frame: this effect runs before the parent popup's showModal(), and a
  // closed dialog has nothing to scroll.
  useEffect(() => {
    if (!starting) return;
    const frame = requestAnimationFrame(() => statusRef.current?.scrollIntoView({ block: 'nearest' }));
    return () => cancelAnimationFrame(frame);
  }, [starting]);

  // Nothing has gone wrong yet, so no error panel and no diagnosis capture.
  if (starting) {
    return <div ref={statusRef} className="docker-install-card" role="status"><div className="docker-install-note">{ui('startingDockerDesktop')} {productName} will continue when it is ready.</div></div>;
  }
  const initialError = issue === 'stopped' && autoStart.state === 'manual' ? autoStart.error : null;
  return <FeatureErrorBlock message={message} target={{ feature: 'app-install', appId }} operation={`App Store action for ${productName}`}
    logLabel={`Open installer log (install-${appId}.log)`} onOpenLog={onOpenLog} compact
    recoveryContent={issue
      ? <DockerInstallButton issue={issue} productName={productName} onDockerReady={onDockerReady} initialError={initialError} />
      : codexSignedOutIssue(message)
        // Cortex already drives Codex's own sign-in (external browser); after it succeeds the install is retried.
        ? <CodexCliLoginCard onOpenInternalBrowser={ignoreInternalBrowser} onCloseInternalBrowser={ignoreInternalBrowser} onLoggedIn={onDockerReady} />
        : undefined} />;
}
