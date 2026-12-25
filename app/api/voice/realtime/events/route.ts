import { NextResponse } from 'next/server';
import {
  getRealtimeSession,
  readRealtimeEvents,
  sessionUsesNativeRealtimeExecutor,
  type RealtimeEvent,
} from '@/lib/voice/codex-realtime-session';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

function asObject(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' ? value as Record<string, unknown> : {};
}

function isRelayExecuteTaskItem(value: unknown): boolean {
  const item = asObject(value);
  const namespace = typeof item.namespace === 'string' ? item.namespace : '';
  const tool = typeof item.tool === 'string' ? item.tool : '';
  return item.type === 'dynamicToolCall'
    && ((namespace === 'cortex_relay' && tool === 'execute_task') || tool === 'cortex_relay.execute_task');
}

function toClientEvent(event: RealtimeEvent, relayMode: boolean): Record<string, unknown> | null {
  const params = asObject(event.params);
  // Preserve the producing notification so the renderer can upsert repeated
  // itemAdded/started/completed views of one executor item without guessing
  // which lifecycle edge it received.
  const withSeq = (value: Record<string, unknown>) => ({
    ...value,
    sourceMethod: event.method,
    seq: event.seq,
  });
  // Every provider uses an ephemeral Codex turn only to invoke the Cortex relay
  // tools. Its reasoning, tool shell, and final answer are
  // transport scaffolding; the durable provider's cortex/realtime/executor-*
  // events are the work the user should see. Keep the native handoff item,
  // because that is the authoritative spoken-user turn used for reconciliation.
  if (relayMode) {
    if (event.method === 'turn/started' || event.method === 'turn/completed') return null;
    if (event.method === 'item/started' || event.method === 'item/completed') {
      // The request passed into execute_task can be normalized by the relay.
      // Forward it as hidden reconciliation metadata; the reducer records it
      // as an alias and never exposes this transport tool in the work chip.
      if (!isRelayExecuteTaskItem(params.item)) return null;
    }
    if (event.method === 'item/agentMessage/delta') return null;
    if (event.method === 'thread/realtime/itemAdded') {
      const item = asObject(params.item);
      if (item.type !== 'handoff_request' && !isRelayExecuteTaskItem(item)) return null;
    }
  }
  switch (event.method) {
    case 'thread/realtime/transcript/delta':
      return withSeq({ type: 'transcript', role: params.role, delta: params.delta });
    case 'thread/realtime/transcript/done':
      return withSeq({ type: 'transcript_done', role: params.role, text: params.text });
    case 'thread/realtime/itemAdded':
      return withSeq({ type: 'item', item: params.item });
    case 'thread/realtime/error':
    case 'error': {
      // Codex app-server `error` notifications carry `{ error: { message } }`;
      // forward the text so the call says why it stopped, not a generic label.
      const nested = asObject(params.error);
      const message = [params.message, params.error, nested.message]
        .find((value): value is string => typeof value === 'string' && value.trim() !== '');
      return withSeq({ type: 'error', error: message || 'Codex realtime voice failed' });
    }
    case 'thread/realtime/closed':
      return withSeq({ type: 'closed', reason: params.reason ?? null });
    case 'turn/started': {
      const turn = asObject(params.turn);
      return withSeq({ type: 'turn_started', turnId: turn.id || params.turnId });
    }
    case 'turn/completed': {
      const turn = asObject(params.turn);
      return withSeq({
        type: 'turn_completed',
        turnId: turn.id || params.turnId,
        status: turn.status || params.status,
      });
    }
    case 'item/agentMessage/delta':
      return withSeq({
        type: 'delta',
        itemId: params.itemId || params.item_id,
        text: params.delta || '',
      });
    case 'item/started':
    case 'item/completed':
      return withSeq({ type: 'item', item: params.item });
    case 'cortex/realtime/approval':
      return withSeq({ ...params, type: 'approval' });
    case 'cortex/realtime/audio-control':
      return withSeq({ ...params, type: 'audio_control' });
    case 'cortex/realtime/computer-settings':
      return withSeq({ ...params, type: 'computer_settings' });
    case 'cortex/realtime/open-jarvis-live':
      return withSeq({ type: 'open_jarvis_live' });
    case 'cortex/realtime/host-speech':
      return withSeq({ ...params, type: 'host_speech' });
    case 'cortex/realtime/voice-history-warning':
      return withSeq({ type: 'voice_history_warning' });
    case 'cortex/realtime/recovery-requested':
      return withSeq({ ...params, type: 'recovery_requested' });
    case 'cortex/realtime/speech-result-available':
      return withSeq({ ...params, type: 'speech_result_available' });
    case 'cortex/realtime/executor-started':
      return withSeq({ ...params, type: 'executor_started' });
    case 'cortex/realtime/executor-queued':
      return withSeq({ ...params, type: 'executor_queued' });
    case 'cortex/realtime/executor-stopping':
      return withSeq({ ...params, type: 'executor_stopping' });
    case 'cortex/realtime/turn-control':
      return withSeq({ ...params, type: 'turn_control' });
    case 'cortex/realtime/timeline':
      return withSeq({ ...params, type: 'timeline' });
    case 'cortex/realtime/result-ready':
      return withSeq({ ...params, type: 'result_ready' });
    case 'cortex/realtime/result-sent':
      return withSeq({ ...params, type: 'result_sent' });
    case 'cortex/realtime/result-context-appended':
      return withSeq({ ...params, type: 'result_context_appended' });
    case 'cortex/realtime/result-speech-started':
      return withSeq({ ...params, type: 'result_speech_started' });
    case 'cortex/realtime/result-speech-done':
      return withSeq({ ...params, type: 'result_speech_done' });
    case 'cortex/realtime/app-alert':
      return withSeq({ ...params, type: 'app_alert' });
    case 'cortex/realtime/call-stop-requested':
      return withSeq({ ...params, type: 'call_stop_requested' });
    case 'cortex/realtime/business-call-completed':
      return withSeq({ ...params, type: 'business_call_completed' });
    case 'cortex/realtime/inbound-call-completed':
      return withSeq({ ...params, type: 'inbound_call_completed' });
    case 'cortex/realtime/executor-event':
      return withSeq({ type: 'executor_event', event: params.event });
    case 'cortex/realtime/executor-delta':
      return withSeq({ type: 'executor_delta', text: params.text || '' });
    case 'cortex/realtime/executor-session-started':
      return withSeq({ ...params, type: 'executor_session_started' });
    case 'cortex/realtime/screen-task':
      return withSeq({ ...params, type: 'screen_task' });
    case 'cortex/realtime/browser-opened':
      return withSeq({ ...params, type: 'browser_opened' });
    case 'cortex/realtime/personality-changed':
      return withSeq({ ...params, type: 'personality_changed' });
    case 'cortex/realtime/executor-completed':
      return withSeq({ ...params, type: 'executor_completed' });
    case 'cortex/realtime/replay-gap':
      return withSeq({
        type: 'error',
        error: 'Realtime voice event history was truncated before reconnect. Restart the voice call to resynchronize.',
      });
    default:
      return null;
  }
}

export async function GET(req: Request) {
  const url = new URL(req.url);
  const sessionId = url.searchParams.get('sessionId')?.trim() || '';
  const rawFrom = url.searchParams.get('from') ?? '0';
  const from = /^\d+$/.test(rawFrom) ? Number(rawFrom) : NaN;
  if (!sessionId || !Number.isSafeInteger(from)) {
    return NextResponse.json({ error: 'sessionId and a non-negative from cursor are required' }, { status: 400 });
  }
  const session = getRealtimeSession(sessionId);
  if (!session) {
    return NextResponse.json({ error: 'Codex realtime voice session was not found' }, { status: 404 });
  }

  const encoder = new TextEncoder();
  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      let closed = false;
      const send = (event: Record<string, unknown>) => {
        if (closed) return;
        try {
          controller.enqueue(encoder.encode(`${JSON.stringify(event)}\n`));
        } catch {
          closed = true;
        }
      };
      try {
        for await (const event of readRealtimeEvents(sessionId, from, req.signal)) {
          // A business call owned by a Codex session still runs through the
          // isolated speech relay. Derive the transport from the actual
          // session context, not merely its durable owner provider.
          const line = toClientEvent(event, !sessionUsesNativeRealtimeExecutor(session));
          if (line) send(line);
        }
      } catch (error: any) {
        send({ type: 'error', error: error?.message || 'Could not read Codex realtime voice events' });
      } finally {
        closed = true;
        try { controller.close(); } catch { /* reader already closed */ }
      }
    },
  });
  return new Response(stream, {
    headers: {
      'Content-Type': 'application/x-ndjson; charset=utf-8',
      'Cache-Control': 'no-cache, no-transform',
    },
  });
}
