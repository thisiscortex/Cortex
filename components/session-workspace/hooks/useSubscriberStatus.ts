'use client';
import { useEffect, useRef, useState } from 'react';
import type { Provider } from '../types';
import { subscribeSubscriber } from '../subscriberPoller';
import { isClaudeDesktopRequiredCode } from '../../provider-onboarding/cliErrorPredicates';
type ResumeAction = { code?: string; actionUrl?: string; actionLabel?: string; actionKind?: string };
type ResumeEvent = { ts: string; event: string; session_id?: string; reason?: string };
/** Own the BotControl status slice. Compare at the owner before dispatch so an
 * unchanged response cannot create an object or a no-op reconciliation commit. */
export function useSubscriberStatus(notifyResume: (event: ResumeEvent) => void) {
  const [remoteResume, setRemoteResume] = useState<Record<Provider, boolean>>({ claude: false, codex: false, meta: false, local: false, antigravity: false, grok: false, kimi: false });
  const [resumeError, setResumeError] = useState<string | null>(null);
  const [resumeAction, setResumeAction] = useState<ResumeAction | null>(null);
  const [resumeEmail, setResumeEmail] = useState<string | null>(null);
  const current = useRef({ remoteResume, resumeError, resumeAction, resumeEmail });
  current.current = { remoteResume, resumeError, resumeAction, resumeEmail };
  const lastResumeTsRef = useRef<string | null>(null);
  useEffect(() => subscribeSubscriber((d) => {
    const providers = {
      claude: d.providers?.claude === true || (d.enabled === true && !d.providers),
      codex: d.providers?.codex === true,
      meta: false,
      local: d.providers?.local === true,
      antigravity: false,
      grok: false,
      kimi: false,
    };
    if (JSON.stringify(current.current.remoteResume) !== JSON.stringify(providers)) setRemoteResume(providers);
    if (d.email && d.email !== current.current.resumeEmail) setResumeEmail(d.email);
    if (d.lastErrorInfo && isClaudeDesktopRequiredCode(d.lastErrorInfo.code)) {
      const nextError = d.lastErrorInfo.error || 'Claude Desktop must be installed and signed in before continuing.';
      if (nextError !== current.current.resumeError) setResumeError(nextError);
      const nextAction = {
        code: d.lastErrorInfo.code,
        actionUrl: typeof d.lastErrorInfo.actionUrl === 'string' ? d.lastErrorInfo.actionUrl : undefined,
        actionLabel: typeof d.lastErrorInfo.actionLabel === 'string' ? d.lastErrorInfo.actionLabel : undefined,
        actionKind: typeof d.lastErrorInfo.actionKind === 'string' ? d.lastErrorInfo.actionKind : undefined,
      };
      if (JSON.stringify(nextAction) !== JSON.stringify(current.current.resumeAction)) setResumeAction(nextAction);
    } else if (!d.lastError) {
      if (current.current.resumeError !== null) setResumeError(null);
      if (current.current.resumeAction !== null) setResumeAction(null);
    } else {
      if (current.current.resumeError !== d.lastError) setResumeError(d.lastError);
    }

    const latest = d.latestResume as
      | { ts: string; event: string; session_id?: string; reason?: string }
      | null;
    if (latest?.ts) {
      // First poll just establishes a baseline; don't replay log history.
      if (lastResumeTsRef.current === null) {
        lastResumeTsRef.current = latest.ts;
      } else if (latest.ts !== lastResumeTsRef.current) {
        lastResumeTsRef.current = latest.ts;
        notifyResume(latest);
      }
    }

  }), [notifyResume]);
  return { remoteResume, setRemoteResume, resumeError, setResumeError, resumeAction, setResumeAction, resumeEmail, setResumeEmail };
}
