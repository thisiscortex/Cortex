'use client';

import { useCallback, useRef } from 'react';
import { confirmedVoiceCommand } from '@/lib/voice/claude-native/call-setup';
import { ClaudeVoiceClient, type ClaudeVoiceClientOptions } from '@/lib/voice/claude-native/client';
import type { ClaudeVoiceEvent } from '@/lib/voice/claude-native/protocol';
import { parseVoiceCommand, type VoiceCommand } from '@/lib/voice/claude-native/voice-command';
import type { VoiceConversationState, VoiceTurnOptions } from '@/lib/voice/types';

export interface ClaudeVoiceCallBindings {
  send: (text: string, options: VoiceTurnOptions) => Promise<void>;
  isBusy: () => boolean;
  stopTurn: () => void;
  setState: (state: VoiceConversationState) => void;
  setPartial: (text: string) => void;
  /** Feeds the chat's live transcript, the same one Codex calls write to. */
  transcript: (event: { type: 'transcript' | 'transcript_done'; role: 'user' | 'assistant'; delta?: string; text?: string; seq: number; spokenAt: number }) => void;
  /** Keeps this call's saved lines out of the history shown beside its live ones. */
  identified: (historyCallId: string) => void;
  /** The session that keeps the spoken lines; null while the chat is a draft. */
  historyTarget: () => { provider: string; slug: string; sessionId: string } | null;
  command: (command: Exclude<VoiceCommand, { kind: 'end' }>) => Promise<{ ok: boolean; summary: string }>;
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

  const unsavedRef = useRef<{ id: string; role: 'user' | 'assistant'; text: string; timestamp: number }[]>([]);
  const partialRef = useRef('');
  // When the sentence still being heard began.
  const partialAtRef = useRef(0);
  // The live transcript drops an event without a new sequence number.
  const seqRef = useRef(0);
  const callKeyRef = useRef('');
  // The command just heard, so the task the voice makes of it is not run twice.
  const commandRef = useRef<Promise<{ ok: boolean; summary: string }> | null>(null);
  // Only the voice's answer to the user can confirm a control, not a later report.
  const answeringRef = useRef(false);

  const saveLines = () => {
    const target = latest.current.historyTarget();
    if (!target || !unsavedRef.current.length) return;
    const lines = unsavedRef.current.splice(0);
    void fetch('/api/voice/claude/history', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ...target, call: callKeyRef.current, lines }),
      keepalive: true,
    }).catch(() => {});
  };

  const runCommand = (command: VoiceCommand) => {
    if (command.kind === 'end') {
      stop();
      latest.current.ended(null);
      return;
    }
    commandRef.current = latest.current.command(command)
      .catch(() => ({ ok: false, summary: 'That could not be done.' }));
  };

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
      // A draft's first task is what gives it a session to save under.
      saveLines();
    }
  };

  const handle = (client: ClaudeVoiceClient, event: ClaudeVoiceEvent) => {
    if (clientRef.current !== client) return;
    const ui = latest.current;
    switch (event.type) {
      case 'state':
        if (event.state === 'capturing') {
          ui.setPartial('');
          commandRef.current = null;
        }
        ui.setState(event.state);
        break;
      case 'partial':
        ui.setPartial(event.text);
        // Interim text is cumulative and may be revised; the transcript only
        // takes additions, and the final line replaces whatever it holds.
        if (event.text.startsWith(partialRef.current)) {
          if (!partialRef.current) partialAtRef.current = Date.now();
          ui.transcript({ type: 'transcript', role: 'user', delta: event.text.slice(partialRef.current.length), seq: ++seqRef.current, spokenAt: partialAtRef.current });
          partialRef.current = event.text;
        }
        break;
      case 'line': {
        ui.setPartial(event.text);
        const saidAt = event.role === 'user' && partialRef.current ? partialAtRef.current : Date.now();
        if (event.role === 'user') partialRef.current = '';
        ui.transcript({ type: 'transcript_done', role: event.role, text: event.text, seq: ++seqRef.current, spokenAt: saidAt });
        unsavedRef.current.push({ id: event.id, role: event.role, text: event.text, timestamp: saidAt });
        saveLines();
        if (event.role === 'user') {
          const command = parseVoiceCommand(event.text);
          commandRef.current = null;
          if (command) runCommand(command);
        } else if (answeringRef.current && !commandRef.current) {
          const command = confirmedVoiceCommand(event.text);
          if (command) runCommand(command);
        }
        answeringRef.current = event.role === 'user';
        break;
      }
      case 'task': {
        const command = parseVoiceCommand(event.text);
        if (command && !commandRef.current) runCommand(command);
        if (command?.kind === 'end') break;
        if (commandRef.current) {
          void commandRef.current.then(({ ok, summary }) => client.result(event.taskId, ok ? 'done' : 'failed', summary));
          break;
        }
        queueRef.current = queueRef.current.then(() => runTask(client, event.taskId, event.text));
        break;
      }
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
    unsavedRef.current = [];
    partialRef.current = '';
    commandRef.current = null;
    answeringRef.current = false;
    callKeyRef.current = Date.now().toString(36);
    latest.current.identified(`claude-${callKeyRef.current}`);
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
