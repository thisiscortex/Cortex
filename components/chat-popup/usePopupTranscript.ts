'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import type { ChatMessage } from '@/lib/types';
import type { ChatPopupTarget } from '@/lib/chat-popup';
import type { WorkerTranscriptChatBridgeProps } from '@/components/session-workspace/WorkerTranscriptChatBridge';
import { workerSessionPageUrl } from '@/components/session-workspace/sessionPageUrls';

export function usePopupTranscript(target: ChatPopupTarget) {
  const url = '/api/session/' + encodeURIComponent(target.slug) + '/' + encodeURIComponent(target.sessionId);
  const workerUrl = workerSessionPageUrl(url + '?provider=' + target.provider);
  const [messages, setMessages] = useState<ChatMessage[] | null>(null);
  const [title, setTitle] = useState(target.slug);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [epoch, setEpoch] = useState(0);
  const [revision, setRevision] = useState(0);
  const [history, setHistory] = useState<{ hasEarlier: boolean; loadingEarlier: boolean; loadEarlier: () => Promise<boolean> } | null>(null);
  const generation = useRef(0);
  const controller = useRef<AbortController | null>(null);
  const refresh = useCallback(async () => {
    if (workerUrl) { setEpoch(value => value + 1); return; }
    controller.current?.abort();
    const request = ++generation.current;
    const abort = new AbortController();
    controller.current = abort;
    try {
      const response = await fetch(url + '?provider=' + target.provider, { cache: 'no-store', signal: abort.signal });
      const data = await response.json();
      if (!response.ok || data.error) throw new Error(data.error || 'Could not read this session.');
      if (abort.signal.aborted || request !== generation.current) return;
      setMessages(Array.isArray(data.messages) ? data.messages : []);
      setTitle(data.title || target.slug);
      setError(null);
      setLoading(false);
      setRevision(value => value + 1);
    } catch (reason) {
      if (!abort.signal.aborted) { setError(reason instanceof Error ? reason.message : 'Could not read this session.'); setLoading(false); }
    }
  }, [url, target.provider, target.slug, workerUrl]);
  useEffect(() => {
    setMessages(null); setTitle(target.slug); setLoading(true); setError(null); setHistory(null);
    if (!workerUrl) void refresh();
    return () => { generation.current++; controller.current?.abort(); };
  }, [refresh, workerUrl, target.slug]);
  const onWorkerSnapshot = useCallback<WorkerTranscriptChatBridgeProps['onSnapshot']>(snapshot => {
    setMessages(current => current?.length === snapshot.messages.length && current.every((message, index) => message === snapshot.messages[index])
      ? current : [...snapshot.messages]);
    if (snapshot.conversation.title.status === 'available') setTitle(snapshot.conversation.title.value);
    setHistory({ hasEarlier: snapshot.hasEarlier, loadingEarlier: snapshot.loadingEarlier, loadEarlier: snapshot.loadEarlier });
    setLoading(false); setError(null); setRevision(value => value + 1);
  }, []);
  const onWorkerReadError = useCallback((value: string | null) => { setError(value); if (value) setLoading(false); }, []);
  return { url, workerUrl, messages, title, loading, error, epoch, revision, refresh, history, onWorkerSnapshot, onWorkerReadError };
}
