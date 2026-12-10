import { openAppServerSideChatThread, type AppServerClient } from '@/lib/engines/codex-app-server';
import { metaSideChatAppServerOptions } from '@/lib/engines/meta';
import type { CodexHarnessProvider } from '@/lib/codex-harness-provider';
import { findCodexBin } from '@/lib/paths';
import { CODEX_SIDE_CHAT_DEVELOPER_INSTRUCTIONS, codexSideChatMessage } from './prompts';
import { sideChatToolDetail } from './tool-detail';
import type {
  SessionSideChatEvent,
  SessionSideChatRunner,
  SessionSideChatRunnerInput,
  SessionSideChatTurnOutcome,
} from './types';

export interface CodexSideChatLaunchOptions {
  /** Verifier hooks: a fake app-server. */
  readonly binPath?: string;
  readonly binArgsPrefix?: readonly string[];
}

/** Item types that are tool work rather than the conversation itself. */
const TOOL_ITEM_LABEL: Record<string, string> = {
  commandExecution: 'command',
  fileChange: 'edit',
  mcpToolCall: 'tool',
  dynamicToolCall: 'tool',
  webSearch: 'search',
};

interface ActiveTurn {
  readonly emit: (event: SessionSideChatEvent) => void;
  readonly resolve: (outcome: SessionSideChatTurnOutcome) => void;
  providerTurnId?: string;
  text: string;
  separatorPending: boolean;
  interrupted: boolean;
}

/**
 * Forks a Codex or Meta thread into an ephemeral read-only side chat
 * (see capabilities.ts). The fork exists only while this client is open.
 */
export async function startCodexSideChatRunner(
  input: SessionSideChatRunnerInput & { readonly provider: CodexHarnessProvider },
  options: CodexSideChatLaunchOptions = {},
): Promise<SessionSideChatRunner> {
  const providerOptions = input.provider === 'meta' ? await metaSideChatAppServerOptions(input.sessionId) : {};
  const { client, threadId } = await openAppServerSideChatThread({
    provider: input.provider,
    binPath: options.binPath || findCodexBin(),
    binArgsPrefix: options.binArgsPrefix,
    cwd: input.cwd,
    threadId: input.sessionId,
    developerInstructions: CODEX_SIDE_CHAT_DEVELOPER_INSTRUCTIONS,
    model: input.model,
    ...providerOptions,
  });
  return new CodexSideChatRunner(client, threadId, input.effort, input.replay);
}

class CodexSideChatRunner implements SessionSideChatRunner {
  private alive = true;
  private turn: ActiveTurn | null = null;

  constructor(
    private readonly client: AppServerClient,
    private readonly threadId: string,
    private readonly effort: string | undefined,
    private replay: string | undefined,
  ) {
    // No approval handler: any request the read-only sandbox raises is denied.
    client.setTurnHandlers({ onNotification: (method, params) => this.onNotification(method, params) });
    client.whenClosed().catch(() => this.onExit());
  }

  isAlive(): boolean {
    return this.alive && this.client.isAlive();
  }

  async sendTurn(text: string, emit: (event: SessionSideChatEvent) => void): Promise<SessionSideChatTurnOutcome> {
    if (!this.isAlive()) return { text: '', interrupted: false, error: 'The side chat stopped.', respawn: true };
    if (this.turn) return { text: '', interrupted: false, error: 'A side chat reply is already running.' };
    const prompt = codexSideChatMessage(text, this.replay);
    this.replay = undefined;
    const done = new Promise<SessionSideChatTurnOutcome>((resolve) => {
      this.turn = { emit, resolve, text: '', separatorPending: false, interrupted: false };
    });
    const turn = this.turn!;
    try {
      const started: any = await this.client.request('turn/start', {
        threadId: this.threadId,
        input: [{ type: 'text', text: prompt, text_elements: [] }],
        ...(this.effort ? { effort: this.effort } : {}),
      });
      if (typeof started?.turn?.id === 'string') turn.providerTurnId = started.turn.id;
      // Stop was pressed before the provider turn id was known.
      if (turn.interrupted) await this.requestInterrupt(turn);
    } catch (error) {
      this.finish(turn, { error: error instanceof Error ? error.message : 'The side chat reply failed.' });
    }
    return done;
  }

  async interrupt(): Promise<void> {
    const turn = this.turn;
    if (!turn || turn.interrupted) return;
    turn.interrupted = true;
    if (turn.providerTurnId) await this.requestInterrupt(turn);
  }

  close(): void {
    if (!this.alive) return;
    this.alive = false;
    this.client.clearTurnHandlers();
    if (this.turn) this.finish(this.turn, {});
    // The spawned app-server takes the ephemeral fork with it.
    this.client.close();
  }

  private async requestInterrupt(turn: ActiveTurn): Promise<void> {
    await this.client.request('turn/interrupt', { threadId: this.threadId, turnId: turn.providerTurnId })
      .catch(() => {});
  }

  private onNotification(method: string, params: any): void {
    const turn = this.turn;
    if (!turn || (params?.threadId && params.threadId !== this.threadId)) return;
    if (method === 'item/started') {
      const item = params?.item;
      if (item?.type === 'agentMessage') {
        turn.separatorPending = turn.text.length > 0;
        return;
      }
      const label = TOOL_ITEM_LABEL[item?.type];
      if (label) {
        const tool = item.type === 'mcpToolCall' && typeof item.tool === 'string' ? item.tool : label;
        turn.emit({ type: 'tool_use', tool, detail: sideChatToolDetail(label, item) });
      }
      return;
    }
    if (method === 'item/agentMessage/delta') {
      const text = String(params?.delta || '');
      if (!text) return;
      const chunk = turn.separatorPending ? `\n\n${text}` : text;
      turn.separatorPending = false;
      turn.text += chunk;
      turn.emit({ type: 'delta', text: chunk });
      return;
    }
    if (method === 'turn/completed') {
      const status = params?.turn?.status;
      const error = status === 'failed'
        ? String(params?.turn?.error?.message || 'The side chat reply failed.')
        : undefined;
      this.finish(turn, error && !turn.interrupted ? { error } : {});
    }
  }

  private finish(turn: ActiveTurn, extra: { error?: string; respawn?: boolean }): void {
    if (this.turn !== turn) return;
    this.turn = null;
    turn.resolve({ text: turn.text, interrupted: turn.interrupted, ...extra });
  }

  private onExit(): void {
    if (!this.alive) return;
    this.alive = false;
    const turn = this.turn;
    if (turn) this.finish(turn, turn.interrupted ? { respawn: true } : { error: 'The side chat stopped unexpectedly.', respawn: true });
  }
}
