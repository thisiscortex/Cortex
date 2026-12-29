'use client';

import { useCallback, useRef } from 'react';
import { ClaudeVoiceClient, type ClaudeVoiceClientOptions } from '@/lib/voice/claude-native/client';
import type { ClaudeVoiceEvent } from '@/lib/voice/claude-native/protocol';
import type { VoiceConversationState, VoiceTurnOptions } from '@/lib/voice/types';

export interface ClaudeVoiceCallBindings {
  send: (text: string, options: VoiceTurnOptions) => Promise<void>;
  isBusy: () => boolean;
  stopTurn: () => void;
  setState: (state: VoiceConversationState) => void;
  setPartial: (text: string) => void;
  /** The call ended by itself; `failure` is null for a clean hang-up. */
  ended: (failure: string | null) => void;
}

/**
 * Runs Claude voice tasks as ordinary chat turns, so approvals, the transcript
 * and Stop behave exactly as for a typed message.
 */
export function useClaudeVoiceCall(bindings: ClaudeVoiceCallBindings) {
  const latest = useRef(bindings);
  latest.current = bindings;
  const clientRef = useRef<ClaudeVoiceClient | null>(null);
  const startAbortRef = useRef<AbortController | null>(null);
  const queueRef = useRef<Promise<void>>(Promise.resolve());
  const stoppedTasksRef = useRef(new Set<string>());
  const activeTaskRef = useRef<string | null>(null);

  const stop = useCallback(() => {
    startAbortRef.current?.abort();
    startAbortRef.current = null;
    const client = clientRef.current;
    clientRef.current = null;
    client?.destroy();
  }, []);

  const runTask = async (client: ClaudeVoiceClient, taskId: string, text: string) => {
    if (clientRef.current !== client || stoppedTasksRef.current.has(taskId)) return;
    const busy = latest.current.isBusy();
    activeTaskRef.current = taskId;
    let reply: string | undefined;
    try {
      await latest.current.send(text, {
        voice: true,
        voiceSpoken: false,
        language: 'en',
        narration: 'off',
        onReply: (value) => { reply = value; },
        onApproval: () => client.status(taskId, 'Waiting for the user to approve this on screen.'),
      });
      if (reply !== undefined) client.result(taskId, 'done', reply);
      else if (busy) client.result(taskId, 'done', 'Added to the work already running. Its answer will show in the chat.');
      else client.result(taskId, 'failed', 'The request did not finish. The chat on screen shows why.');
    } catch (error) {
      client.result(taskId, 'failed', error instanceof Error ? error.message : 'The request could not be sent.');
    } finally {
      activeTaskRef.current = null;
    }
  };

  const handle = (client: ClaudeVoiceClient, event: ClaudeVoiceEvent) => {
    if (clientRef.current !== client) return;
    const ui = latest.current;
    switch (event.type) {
      case 'state':
        if (event.state === 'capturing') ui.setPartial('');
        ui.setState(event.state);
        break;
      case 'partial':
        ui.setPartial(event.text);
        break;
      case 'line':
        ui.setPartial(event.text);
        break;
      case 'task':
        queueRef.current = queueRef.current.then(() => runTask(client, event.taskId, event.text));
        break;
      case 'follow_up':
        // Steers the running turn; its result still answers the original task.
        void ui.send(event.text, { voice: true, voiceSpoken: false, language: 'en', narration: 'off' })
          .catch(() => client.status(event.taskId, 'The follow-up could not be added to the running work.'));
        break;
      case 'task_stop':
        stoppedTasksRef.current.add(event.taskId);
        if (activeTaskRef.current === event.taskId) ui.stopTurn();
        break;
      case 'error':
        stop();
        ui.ended(event.error);
        break;
      case 'closed':
        stop();
        ui.ended(null);
        break;
    }
  };

  /** Resolves once connected to the server; rejects so the caller can fall back. */
  const start = async (options: Omit<ClaudeVoiceClientOptions, 'signal'>): Promise<boolean> => {
    stop();
    const abort = new AbortController();
    startAbortRef.current = abort;
    stoppedTasksRef.current = new Set();
    queueRef.current = Promise.resolve();
    let client: ClaudeVoiceClient | null = null;
    try {
      client = await ClaudeVoiceClient.create({ ...options, signal: abort.signal }, {
        onEvent: (event) => { if (client) handle(client, event); },
        onLost: (reason) => {
          if (!client || clientRef.current !== client) return;
          stop();
          latest.current.ended(reason);
        },
      });
    } catch (error) {
      if (startAbortRef.current === abort) startAbortRef.current = null;
      if (abort.signal.aborted) return false;
      throw error;
    }
    if (abort.signal.aborted) {
      client.destroy();
      return false;
    }
    clientRef.current = client;
    latest.current.setState('armed');
    return true;
  };

  return { clientRef, startAbortRef, start, stop };
}
