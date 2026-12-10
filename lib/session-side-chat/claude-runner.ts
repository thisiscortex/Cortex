import { spawn, type ChildProcess } from 'child_process';
import { ensureClaudeCliLoggedIn, type ClaudeCliLaunchOptions } from '@/lib/claude-cli-auth';
import { scrubLocalConciergeProviderEnvironment } from '@/lib/local-concierge/mcp';
import { scrubMetaApiSecrets } from '@/lib/meta-model-api/config';
import { CLAUDE_NO_AUTO_UPDATE_ENV, findClaudeBin } from '@/lib/paths';
import { ensureClaudeLoginFresh } from '@/lib/claude-login-refresh';
import { withClaudeProviderAuthSettings } from '@/lib/provider-auth';
import { claudeSideChatMessage } from './prompts';
import { CLAUDE_SIDE_CHAT_TOOLS, claudeSideChatGuardSettings, isSideChatTool, SIDE_CHAT_ROOT_ENV } from './read-guard';
import { sideChatToolDetail } from './tool-detail';
import type {
  SessionSideChatEvent,
  SessionSideChatRunner,
  SessionSideChatRunnerInput,
  SessionSideChatTurnOutcome,
} from './types';

/** How long an interrupt may take before the fork is killed and respawned. */
const INTERRUPT_GRACE_MS = 5_000;
const CLOSE_GRACE_MS = 1_000;
const STDERR_MAX_CHARS = 16 * 1024;
/** API error after which a Claude fork's history keeps failing; respawn with replay. */
const POISONED_FORK = /text content blocks must (?:be non-empty|contain non-whitespace text)/i;

export interface ClaudeSideChatLaunchOptions extends ClaudeCliLaunchOptions {
  /** Verifier hook: skip `claude auth status`. */
  readonly skipLoginCheck?: boolean;
}

interface ActiveTurn {
  readonly emit: (event: SessionSideChatEvent) => void;
  readonly resolve: (outcome: SessionSideChatTurnOutcome) => void;
  text: string;
  separatorPending: boolean;
  interrupted: boolean;
  guardBreach: boolean;
  interruptTimer?: NodeJS.Timeout;
}

/**
 * Starts one long-lived Claude fork for a side chat (see capabilities.ts).
 * No MCP servers, no permission bypass, only Read/Grep/Glob behind the guard
 * hook, nothing persisted by the CLI.
 */
export async function startClaudeSideChatRunner(
  input: SessionSideChatRunnerInput,
  options: ClaudeSideChatLaunchOptions = {},
): Promise<SessionSideChatRunner> {
  if (!options.skipLoginCheck) ensureClaudeCliLoggedIn(options);
  // A side chat can be closed mid-start; it must not renew the login. Verifier binaries skip it.
  if (!options.binPath) await ensureClaudeLoginFresh();
  const args = [
    ...(options.binArgsPrefix || []),
    '-p',
    '--resume', input.sessionId,
    '--fork-session',
    '--no-session-persistence',
    '--input-format', 'stream-json',
    '--output-format', 'stream-json',
    '--verbose',
    '--include-partial-messages',
    '--tools', CLAUDE_SIDE_CHAT_TOOLS.join(','),
    '--permission-mode', 'default',
    '--strict-mcp-config',
    '--mcp-config', JSON.stringify({ mcpServers: {} }),
    '--settings', withClaudeProviderAuthSettings(claudeSideChatGuardSettings(input.cwd)),
    ...(input.model ? ['--model', input.model] : []),
    ...(input.effort ? ['--effort', input.effort] : []),
  ];
  const proc = spawn(options.binPath || findClaudeBin(), args, {
    cwd: input.cwd,
    env: scrubLocalConciergeProviderEnvironment(scrubMetaApiSecrets({
      ...process.env,
      ...CLAUDE_NO_AUTO_UPDATE_ENV,
      CORTEX_BROWSER_CAPABILITY_SECRET: undefined,
      [SIDE_CHAT_ROOT_ENV]: input.cwd,
    })),
    // Not detached: closing stdin (or this server exiting) ends the fork.
    stdio: ['pipe', 'pipe', 'pipe'],
    windowsHide: true,
  });
  return new ClaudeSideChatRunner(proc, input.replay);
}

class ClaudeSideChatRunner implements SessionSideChatRunner {
  private alive = true;
  private buffer = '';
  private stderr = '';
  private turn: ActiveTurn | null = null;
  private readonly toolNames = new Map<string, string>();

  constructor(private readonly proc: ChildProcess, private replay: string | undefined) {
    proc.stdin?.on('error', () => {});
    proc.stdout?.on('data', (chunk: Buffer) => {
      this.buffer += chunk.toString();
      let index: number;
      while ((index = this.buffer.indexOf('\n')) !== -1) {
        const line = this.buffer.slice(0, index);
        this.buffer = this.buffer.slice(index + 1);
        this.handleLine(line);
      }
    });
    proc.stderr?.on('data', (chunk: Buffer) => {
      this.stderr = `${this.stderr}${chunk.toString()}`.slice(-STDERR_MAX_CHARS);
    });
    proc.on('close', () => this.onExit());
    proc.on('error', () => this.onExit());
  }

  isAlive(): boolean {
    return this.alive;
  }

  sendTurn(text: string, emit: (event: SessionSideChatEvent) => void): Promise<SessionSideChatTurnOutcome> {
    if (!this.alive) return Promise.resolve({ text: '', interrupted: false, error: 'The side chat stopped.', respawn: true });
    if (this.turn) return Promise.resolve({ text: '', interrupted: false, error: 'A side chat reply is already running.' });
    const content = claudeSideChatMessage(text, this.replay);
    this.replay = undefined;
    return new Promise((resolve) => {
      this.turn = { emit, resolve, text: '', separatorPending: false, interrupted: false, guardBreach: false };
      this.write({ type: 'user', message: { role: 'user', content }, parent_tool_use_id: null, session_id: '' });
    });
  }

  async interrupt(): Promise<void> {
    const turn = this.turn;
    if (!turn || turn.interrupted) return;
    turn.interrupted = true;
    this.write({ type: 'control_request', request_id: `side-chat-interrupt-${Date.now()}`, request: { subtype: 'interrupt' } });
    // The CLI ends an interrupted turn with a `result`. If it never does, kill
    // the fork; the service replays the history into a new one.
    turn.interruptTimer = setTimeout(() => {
      if (this.turn !== turn) return;
      this.finish({ respawn: true });
      this.kill();
    }, INTERRUPT_GRACE_MS);
    turn.interruptTimer.unref?.();
  }

  close(): void {
    if (!this.alive) return;
    this.proc.stdin?.end();
    const timer = setTimeout(() => this.kill(), CLOSE_GRACE_MS);
    timer.unref?.();
  }

  private kill(): void {
    try { this.proc.kill('SIGTERM'); } catch { /* already gone */ }
  }

  private write(message: unknown): void {
    if (!this.alive || !this.proc.stdin?.writable) return;
    this.proc.stdin.write(`${JSON.stringify(message)}\n`);
  }

  private handleLine(line: string): void {
    if (!line.trim()) return;
    let event: any;
    try { event = JSON.parse(line); } catch { return; }
    const turn = this.turn;
    if (!turn) return;
    if (event.type === 'stream_event') {
      // Sub-agents cannot run here, but never mix a child's text into the reply.
      if (event.parent_tool_use_id) return;
      const inner = event.event;
      if (inner?.type === 'message_start') {
        turn.separatorPending = turn.text.length > 0;
      } else if (inner?.type === 'content_block_delta' && inner.delta?.type === 'text_delta') {
        const text = String(inner.delta.text || '');
        if (!text) return;
        const chunk = turn.separatorPending ? `\n\n${text}` : text;
        turn.separatorPending = false;
        turn.text += chunk;
        turn.emit({ type: 'delta', text: chunk });
      }
      return;
    }
    if (event.type === 'assistant' && !event.parent_tool_use_id) {
      for (const block of event.message?.content ?? []) {
        if (block?.type !== 'tool_use') continue;
        const tool = String(block.name || 'tool');
        if (block.id) this.toolNames.set(String(block.id), tool);
        turn.emit({ type: 'tool_use', tool, detail: sideChatToolDetail(tool, block.input) });
      }
      return;
    }
    if (event.type === 'user') {
      for (const block of event.message?.content ?? []) {
        if (block?.type !== 'tool_result' || !block.tool_use_id) continue;
        const tool = this.toolNames.get(String(block.tool_use_id));
        // A result for a tool outside the whitelist means the guard was bypassed.
        if (tool && !isSideChatTool(tool) && block.is_error !== true) turn.guardBreach = true;
      }
      return;
    }
    if (event.type === 'result') {
      const failed = event.is_error === true || (event.subtype && event.subtype !== 'success');
      const message = failed ? resultErrorMessage(event) : undefined;
      this.finish({
        ...(turn.interrupted ? {} : message ? { error: message } : {}),
        respawn: !!message && POISONED_FORK.test(message),
      });
    }
  }

  private finish(extra: { error?: string; respawn?: boolean }): void {
    const turn = this.turn;
    if (!turn) return;
    this.turn = null;
    if (turn.interruptTimer) clearTimeout(turn.interruptTimer);
    turn.resolve({
      text: turn.text,
      interrupted: turn.interrupted,
      ...(turn.guardBreach ? { guardBreach: true } : {}),
      ...extra,
    });
  }

  private onExit(): void {
    if (!this.alive) return;
    this.alive = false;
    if (this.turn && !this.turn.interrupted) {
      const detail = this.stderr.trim().split('\n').pop();
      this.finish({ error: detail ? `The side chat stopped: ${detail}` : 'The side chat stopped unexpectedly.', respawn: true });
    } else {
      this.finish({ respawn: true });
    }
  }
}

function resultErrorMessage(event: any): string {
  if (typeof event.result === 'string' && event.result.trim()) return event.result.trim();
  if (Array.isArray(event.errors) && event.errors.length) return event.errors.map(String).join('\n');
  return 'The side chat reply failed.';
}
