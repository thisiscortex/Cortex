/**
 * Claude Desktop's Code-tab voice protocol (`agent_chat` + `agent-peer/1`),
 * reduced to what Cortex needs. Pure: no sockets, so it is testable offline.
 * The endpoint is private and may change with any Claude Desktop release.
 */

import { SETUP_MARK } from './call-setup';

export type ClaudeVoiceState = 'capturing' | 'thinking' | 'speaking' | 'armed';

/** What the server relays to the renderer, one NDJSON line each. */
export type ClaudeVoiceEvent =
  /** The hidden setup turn is over; the call may be heard and listened to. */
  | { type: 'ready' }
  | { type: 'state'; state: ClaudeVoiceState }
  | { type: 'partial'; text: string }
  | { type: 'line'; role: 'user' | 'assistant'; text: string; id: string }
  | { type: 'task'; taskId: string; text: string }
  | { type: 'follow_up'; taskId: string; text: string }
  | { type: 'task_stop'; taskId: string }
  | { type: 'error'; error: string }
  | { type: 'closed' };

export type ClaudeTaskOutcome = 'done' | 'failed' | 'stopped';

export interface ClaudeVoiceFrameResult {
  send: Record<string, unknown>[];
  events: ClaudeVoiceEvent[];
}

const RESULT_CHAR_LIMIT = 6_000;
const STATUS_CHAR_LIMIT = 500;
const CLIENT_BUILD = '1797903527';
// Only what this client implements. Claiming the connector-approval
// capabilities would make the server wait for prompts Cortex cannot show.
const CAPABILITIES = [
  'thinking_status', 'session_rollover', 'webrtc_media',
  'agent_peer', 'agent_chat_store', 'agent_joins_turns', 'agent_status',
].join(',');

export function claudeVoiceUrl(input: {
  orgId: string;
  agentSubject: string;
  language?: string;
  timezone?: string;
}): string {
  const url = new URL(`wss://claude.ai/api/ws/voice/webrtc/organizations/${encodeURIComponent(input.orgId)}/agent_chat`);
  const query: Record<string, string> = {
    input_encoding: 'opus',
    input_sample_rate: '16000',
    input_channels: '1',
    output_format: 'pcm_16000',
    language: input.language || 'en-US',
    timezone: input.timezone || 'UTC',
    tts_speed: '1.00',
    server_interrupt_enabled: 'true',
    client_aec: 'true',
    client_platform: 'desktop_app',
    entry_source: 'code_composer',
    connect_reason: 'initial',
    voice: 'buttery',
    model: 'claude-opus-5',
    effort: 'medium',
    chat_memory_mode: 'disabled',
    display_language: 'en-US',
    capabilities: CAPABILITIES,
    client_build: CLIENT_BUILD,
    agent_path: 'local',
    agent_chat: 'code-local',
    agent_subject: input.agentSubject,
    level_for_agent_chat: 'true',
  };
  for (const [key, value] of Object.entries(query)) url.searchParams.set(key, value);
  return url.toString();
}

function record(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {};
}

const text = (value: unknown): string => typeof value === 'string' ? value : '';

export class ClaudeVoiceProtocol {
  private seq = 0;
  private received = 0;
  private readonly openTasks = new Set<string>();

  // The typed setup turn: its echo, reply and states never reach the renderer.
  private setup: 'unsent' | 'sent' | 'answered' | 'done' = 'unsent';

  constructor(private readonly agent: { name: string; setup: string }) {}

  private get settingUp(): boolean {
    return this.setup === 'sent' || this.setup === 'answered';
  }

  private finishSetup(out: ClaudeVoiceFrameResult): void {
    this.setup = 'done';
    out.events.push({ type: 'ready' });
  }

  private peer(data: Record<string, unknown>): Record<string, unknown> {
    return { type: 'agent_peer', data };
  }

  private numbered(type: string, fields: Record<string, unknown>): Record<string, unknown> {
    return this.peer({ type, seq: ++this.seq, ...fields });
  }

  /** Keeps the agent channel alive; the server drops a silent agent. */
  ack(): Record<string, unknown> {
    return this.peer({ type: 'agent.ack', up_to_seq: this.received });
  }

  result(taskId: string, outcome: ClaudeTaskOutcome, reply: string): Record<string, unknown> | null {
    if (!this.openTasks.delete(taskId)) return null;
    return this.numbered('agent.result', {
      task_id: taskId, outcome, text: reply.slice(0, RESULT_CHAR_LIMIT), used_tools: true,
    });
  }

  status(taskId: string, message: string): Record<string, unknown> | null {
    if (!this.openTasks.has(taskId) || !message) return null;
    return this.numbered('agent.status', { task_id: taskId, text: message.slice(0, STATUS_CHAR_LIMIT) });
  }

  receive(frame: unknown): ClaudeVoiceFrameResult {
    const out: ClaudeVoiceFrameResult = { send: [], events: [] };
    const message = record(frame);
    const data = record(message.data);
    const state = (next: ClaudeVoiceState) => {
      if (!this.settingUp) out.events.push({ type: 'state', state: next });
    };
    switch (message.type) {
      case 'session_server_initialized':
        out.send.push(this.peer({
          type: 'agent.hello', protocol: 'agent-peer/1', name: this.agent.name,
          liveness_s: 120, features: ['post_as', 'steps'], up_to_seq: 0,
        }));
        break;
      case 'agent_peer':
        this.receivePeer(data, out);
        break;
      case 'agent_chat_read':
        out.send.push({ type: 'agent_chat_rows', data: { read_id: message.read_id, outcome: 'read', rows: [] } });
        break;
      case 'agent_chat_line': {
        const role = data.speaker === 'user' || data.speaker === 'assistant' ? data.speaker : null;
        const echo = role === 'user' && text(data.text).startsWith(SETUP_MARK);
        // Words from the user mean the setup is over, whatever the server sent.
        if (role === 'user' && !echo && this.settingUp) this.finishSetup(out);
        if (role === 'assistant' && this.settingUp) this.setup = 'answered';
        else if (role && !echo && text(data.text)) {
          out.events.push({ type: 'line', role, text: text(data.text), id: text(data.message_uuid) });
        }
        if (data.message_uuid) {
          out.send.push({ type: 'agent_chat_line_result', data: { message_uuid: data.message_uuid, outcome: 'taken' } });
        }
        break;
      }
      case 'transcription_start':
      case 'server_interrupt':
        state('capturing');
        break;
      case 'transcript_interim':
        if (text(message.text)) out.events.push({ type: 'partial', text: text(message.text) });
        break;
      case 'user_input_end':
        state('thinking');
        break;
      case 'thinking_status':
        if (message.active === true) state('thinking');
        break;
      case 'playback_start':
        state('speaking');
        break;
      case 'playback_end':
        if (this.setup === 'answered') this.finishSetup(out);
        state('armed');
        break;
      case 'transcript_empty':
        state('armed');
        break;
      case 'error':
        out.events.push({
          type: 'error',
          error: text(data.message) || text(message.message) || text(data.error_code) || 'Claude voice failed.',
        });
        break;
      default:
        break;
    }
    return out;
  }

  private receivePeer(data: Record<string, unknown>, out: ClaudeVoiceFrameResult): void {
    if (data.type === 'agent.welcome') {
      // What the voice model is told about the chat and the call controls.
      if (this.setup === 'unsent') {
        this.setup = 'sent';
        // The server drops the frame, silently, without `data.text`.
        out.send.push({ type: 'user_message', text: this.agent.setup, data: { text: this.agent.setup } });
      }
      return;
    }
    const seq = typeof data.seq === 'number' && data.type !== 'agent.ack' ? data.seq : null;
    if (seq !== null) {
      const replayed = seq <= this.received;
      this.received = Math.max(this.received, seq);
      out.send.push(this.ack());
      if (replayed) return;
    }
    const taskId = text(data.task_id);
    if (!taskId) return;
    if (data.type === 'agent.task' && text(data.text)) {
      this.openTasks.add(taskId);
      out.send.push(this.numbered('agent.accepted', { task_id: taskId }));
      if (this.settingUp) {
        const ignored = this.result(taskId, 'done', 'Nothing to do.');
        if (ignored) out.send.push(ignored);
      } else out.events.push({ type: 'task', taskId, text: text(data.text) });
    } else if (data.type === 'agent.follow_up' && text(data.text)) {
      out.events.push({ type: 'follow_up', taskId, text: text(data.text) });
    } else if (data.type === 'agent.stop') {
      out.events.push({ type: 'task_stop', taskId });
      const stopped = this.result(taskId, 'stopped', '');
      if (stopped) out.send.push(stopped);
    }
  }
}
