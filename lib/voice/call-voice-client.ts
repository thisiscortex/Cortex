'use client';

import { ClaudeCallClient } from './claude-call-client';
import { CodexRealtimeClient, type CodexRealtimeCreateOptions, type CodexRealtimeHandlers } from './codex-realtime-client';

/** What a call supervisor needs from whichever service is speaking. */
export type CallVoiceClient = Pick<
  CodexRealtimeClient,
  'setInputMuted' | 'setOutputMuted' | 'requestBusinessCallOpening' | 'destroy' | 'callRecording'
>;

async function claudeSpeaks(): Promise<boolean> {
  try {
    const response = await fetch('/api/local-concierge/outbound/voice', {
      headers: { 'x-cortex-local-concierge-ui': '1' }, cache: 'no-store',
    });
    return response.ok && (await response.json()).engine === 'claude';
  } catch {
    return false;
  }
}

export async function createCallVoiceClient(
  options: CodexRealtimeCreateOptions,
  handlers: CodexRealtimeHandlers,
  opaqueBootstrap: string,
  campaignId: string,
): Promise<CallVoiceClient> {
  return await claudeSpeaks()
    ? ClaudeCallClient.createBusinessCall(
      { sessionId: options.sessionId, provider: options.provider ?? 'codex', campaignId, signal: options.signal },
      handlers,
      opaqueBootstrap,
    )
    : CodexRealtimeClient.createBusinessCall(options, handlers, opaqueBootstrap);
}
