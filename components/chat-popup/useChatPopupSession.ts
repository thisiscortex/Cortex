'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import type { ApprovalUiDecision, ReasoningLevel } from '@/lib/engines/types';
import { createInitialSessionStreamState, type SessionStreamState } from '@/lib/session-stream-reducer';
import { readNdjsonLines } from '@/components/useSessionStream';
import type { ChatPopupTarget } from '@/lib/chat-popup';
import { useLiveTurnObserver } from '@/components/secondary-chat/useLiveTurnObserver';
import { applySecondaryTurnEvent, secondaryTurnError } from '@/components/secondary-chat/turn-state';
import { mergeTurnTranscript } from '@/components/secondary-chat/mergeTurnTranscript';
import { parseAskUserQuestions } from '@/lib/ask-user-question';
import { usePopupTranscript } from './usePopupTranscript';
import { useSessionApprovalSync } from '@/components/secondary-chat/useSessionApprovalSync';
import type { PendingApprovalShape } from '@/lib/session-stream-events';

export function useChatPopupSession(target: ChatPopupTarget, options: { model?: string; reasoning?: ReasoningLevel; browserMemory?: string } = {}) {
  const transcript = usePopupTranscript(target);
  const [responding, setResponding] = useState(false);
  const [settling, setSettling] = useState(false);
  const [directState, setDirectState] = useState<SessionStreamState | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [resolvedApprovalId, setResolvedApprovalId] = useState<string | null>(null);
  const [syncedApproval, setSyncedApproval] = useState<PendingApprovalShape | null>(null);
  useSessionApprovalSync(transcript.url, target.provider, syncedApproval, setSyncedApproval);
  const directTurnId = useRef<string | null>(null);
  const sending = useRef(false);
  const observer = useLiveTurnObserver(target, responding);
  const revision = useRef(transcript.revision);
  revision.current = transcript.revision;
  const reconcileAfter = useRef(-1);
  const reconcile = useCallback(() => {
    reconcileAfter.current = revision.current;
    setSettling(true);
    void transcript.refresh();
  }, [transcript.refresh]);

  useEffect(() => {
    if (observer.terminalEpoch > 0 && !responding) reconcile();
  }, [observer.terminalEpoch, reconcile, responding]);
  useEffect(() => {
    if (observer.replayGap) void transcript.refresh();
  }, [observer.replayGap, transcript.refresh]);
  useEffect(() => {
    if (settling && transcript.revision > reconcileAfter.current && !responding && !observer.observing) {
      setSettling(false);
      setDirectState(null);
    }
  }, [settling, transcript.revision, responding, observer.observing]);

  const activeState = responding || (settling && directState) ? directState : observer.state;
  const displayMessages = transcript.messages && activeState && (responding || settling || observer.observing) && !observer.replayGap
    ? mergeTurnTranscript(transcript.messages, activeState) : transcript.messages;
  const approval = (responding ? directState : observer.state)?.pendingApproval;
  useEffect(() => { setSyncedApproval(approval ?? null); }, [approval]);
  const pendingApproval = syncedApproval?.id !== resolvedApprovalId ? syncedApproval : null;
  const lastUserIndex = displayMessages?.findLastIndex(message => message.role === 'user') ?? -1;
  const pendingQuestion = !responding && !observer.observing && !!displayMessages?.slice(lastUserIndex + 1).some(message => (
    message.role === 'assistant' && message.toolUses?.some(tool => tool.name === 'AskUserQuestion' && parseAskUserQuestions(tool.input))
  ));

  const send = useCallback(async (text: string, files?: File[]) => {
    if ((!text.trim() && !files?.length) || sending.current || observer.observing || settling || transcript.loading) return;
    sending.current = true;
    setResponding(true); setActionError(null); setResolvedApprovalId(null);
    let state: SessionStreamState = { ...createInitialSessionStreamState(), userMessage: { text, timestamp: new Date().toISOString() } };
    setDirectState(state);
    let accepted = false;
    try {
      let attachments: string[] = [];
      if (files?.length) {
        const form = new FormData();
        files.forEach(file => form.append('files', file));
        form.append('slug', target.slug);
        const upload = await fetch('/api/uploads', { method: 'POST', body: form });
        const result = await upload.json();
        if (!upload.ok || result.error) throw new Error(result.error || 'Upload failed.');
        attachments = result.files.map((file: { path: string }) => file.path);
      }
      // No abort on window close: provider ownership is server-side.
      const response = await fetch(transcript.url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...(target.provider === 'meta' ? { 'x-cortex-meta-model-api': '1' } : {}) },
        body: JSON.stringify({ message: text, attachments, provider: target.provider, surface: 'chat-popup', ...options }),
      });
      if (!response.ok) {
        const data = await response.json().catch(() => null);
        throw new Error(data?.error || 'Could not send this message.');
      }
      accepted = true;
      await readNdjsonLines(response, event => {
        state = applySecondaryTurnEvent(state, event, transcript.url);
        directTurnId.current = state.turnId;
        setDirectState(state);
        const failure = secondaryTurnError(state);
        if (failure) setActionError(failure);
      });
      if (state.terminal.kind === 'active') setActionError('The connection ended before task completion was confirmed.');
    } catch (reason) { setActionError(reason instanceof Error ? reason.message : 'Send failed.'); if (!accepted) throw reason; }
    finally {
      directTurnId.current = null;
      sending.current = false;
      setResponding(false);
      if (accepted) reconcile();
      else setDirectState(null);
    }
  }, [observer.observing, settling, transcript.loading, transcript.url, target.provider, target.slug, options.model, options.reasoning, options.browserMemory, reconcile]);

  const decideApproval = useCallback(async (decision: ApprovalUiDecision, answers?: Record<string, string[]>) => {
    if (!pendingApproval) return false;
    try {
      const response = await fetch(pendingApproval.url.replace(/([?#].*)?$/, '/approval$1'), {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id: pendingApproval.id, decision, ...(answers ? { answers } : {}) }),
      });
      const value = await response.json();
      if (!response.ok || value.ok !== true) throw new Error('This approval is no longer pending. Refresh the session.');
      setResolvedApprovalId(pendingApproval.id);
      return true;
    } catch (reason) { setActionError(reason instanceof Error ? reason.message : 'Could not resolve approval.'); return false; }
  }, [pendingApproval]);

  const stop = useCallback(async () => {
    const turnId = directTurnId.current || (observer.observing ? observer.state?.turnId : null);
    if (!turnId) return;
    try {
      const response = await fetch(transcript.url + '/interrupt?provider=' + target.provider, {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ turnId }),
      });
      if (!response.ok) throw new Error('Could not stop this session.');
    } catch { setActionError('Could not stop this session.'); }
  }, [observer.observing, observer.state?.turnId, target.provider, transcript.url]);

  return {
    ...transcript, messages: displayMessages,
    transcriptError: transcript.error,
    error: actionError || secondaryTurnError(observer.state) || transcript.error,
    hasEarlierMessages: transcript.history?.hasEarlier ?? false,
    loadingEarlierMessages: transcript.history?.loadingEarlier ?? false,
    loadEarlierMessages: transcript.history?.loadEarlier,
    responding, observing: observer.observing, settling,
    warning: observer.replayGap ? 'Some live content was unavailable; showing saved history while following this task.' : null,
    pendingApproval, pendingQuestion, send, stop, decideApproval, sendEpoch: transcript.epoch,
  };
}
