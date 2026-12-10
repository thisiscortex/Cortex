import type { CodexRealtimeHandlers } from '@/lib/voice/codex-realtime-client';

export interface ComposerRealtimeCall {
  handlers: CodexRealtimeHandlers;
  destroyed: boolean;
}

declare global {
  interface Window { composerRealtimeCalls: ComposerRealtimeCall[]; }
}

/** Test-only transport: real composer lifecycle callbacks, no media/network. */
export class CodexRealtimeClient {
  readonly historyCallId = 'fixture-history-call';
  private constructor(private call: ComposerRealtimeCall) {}
  static async create(_options: unknown, handlers: CodexRealtimeHandlers) {
    const call = { handlers, destroyed: false };
    (window.composerRealtimeCalls ??= []).push(call);
    handlers.onConnected();
    return new CodexRealtimeClient(call);
  }
  setVoiceFilter() {}
  setInputMuted() {}
  setOutputMuted() {}
  async destroy() { this.call.destroyed = true; }
}
