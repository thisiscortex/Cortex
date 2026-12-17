import type { McpUiRef } from '@/lib/mcp-ui';
import type { ComputerUsePresentation } from '@/lib/computer-use-presentation';
import type { AskQuestion, Conversation, Project } from '@/lib/types';
import type { CortexCapabilityContext } from '@/lib/cortex-skills/types';
import type { CuaSessionIdentity } from '@/lib/cua/mcp-authorization';
import type { LocalConciergeMcpTurnCapability } from '@/lib/local-concierge/mcp-authorization';

export const ENGINE_KINDS = ['claude', 'codex', 'meta', 'local', 'antigravity', 'grok', 'kimi'] as const;
export type EngineKind = (typeof ENGINE_KINDS)[number];
export type ReasoningLevel = 'none' | 'low' | 'medium' | 'high' | 'xhigh' | 'max';
// 'default' asks for approval on writes/commands; 'plan' hard-restricts the
// agent to read-only research until the user approves its proposed plan;
// 'full' skips all approval prompts.
export type PermissionMode = 'default' | 'plan' | 'approve-all' | 'full';

export type ContextUsageSource = 'provider' | 'transcript-estimate';

export interface ContextStatus {
  usedTokens: number;
  limitTokens: number;
  source: ContextUsageSource;
  canCompact: boolean;
  automaticCompaction: boolean;
  unsupportedReason?: string;
}

export interface CompactContextInput {
  slug: string;
  sessionId: string;
  focus?: string;
  signal?: AbortSignal;
}

export interface CompactContextResult {
  sessionId: string;
  status?: ContextStatus;
}

export interface ContextStatusInput {
  slug: string;
  sessionId: string;
}

export interface ReadSessionOptions {
  // Interactive transcript reads may intentionally cap provider history for UI
  // responsiveness. Read-only consumers that require the provider's complete
  // normalized history, such as transcript export, opt in explicitly.
  full?: boolean;
}

// Structured, non-text turn events streamed in order so the live transcript can
// interleave tool activity with the assistant's text — instead of only showing
// tool calls after the turn ends and the rollout is re-fetched. Text itself still
// flows through `onDelta`.
//   - `message`: a new assistant text bubble begins (a fresh agent message).
//   - `tool`: the agent invoked a tool (shell command, MCP/file tool, web search…).
//   - `thinking`: reasoning text; optional blockId joins incremental chunks.
export type TurnStreamEvent =
  | { type: 'message' }
  | { type: 'thinking'; text: string; blockId?: string }
  | { type: 'tool'; name: string; input?: unknown; id?: string; computerUse?: ComputerUsePresentation }
  // Emitted only when a finished tool call carries something renderable —
  // an MCP-UI resource or bounded Computer Use presentation reference. Tool
  // output itself is not streamed into chat state.
  | { type: 'tool_result'; toolUseId: string; ui?: McpUiRef; computerUse?: ComputerUsePresentation }
  | { type: 'subagent'; agent: import('@/lib/types').SubagentRef }
  | { type: 'subagent_activity'; agentId: string; tool?: string; text?: string };

export interface ApprovalRequest {
  kind: 'command' | 'file' | 'tool' | 'plan' | 'question';
  title: string;
  command?: string;
  cwd?: string;
  reason?: string;
  // Full plan markdown for kind 'plan' — kept separate from `reason` so the UI
  // can render it as its own block instead of a one-line explanation.
  body?: string;
  /** Structured user input requested through the shared approval pipeline. */
  questions?: AskQuestion[];
  signature: string;
  source?: 'provider-command' | 'provider-file' | 'provider-permission' | 'provider-mcp' | 'cortex-browser';
  scopeKey?: string;
  networkTarget?: {
    protocol: string;
    host: string;
    port: number | null;
  };
  availableDecisions?: string[];
}

export type ApprovalDecision = 'allow' | 'allow_always' | 'deny' | 'reply_in_chat';

export interface ApprovalCallbackOptions {
  signal?: AbortSignal;
}
export type ApprovalUiDecision = ApprovalDecision | 'approve_all' | 'allow_session_injections';

// User input submitted while a provider turn is already running. The stable
// client id makes the steer endpoint idempotent without logging or persisting
// the message anywhere outside the provider's normal conversation transcript.
export interface SteeringInput {
  clientMessageId: string;
  message: string;
}

// Codex app-server and Grok ACP can accept input through their live provider
// protocol. Other engines leave this unset and use interrupt/resume.
export interface NativeSteerTarget {
  threadId: string;
  providerTurnId: string;
  steer(input: SteeringInput): Promise<void>;
}

// Additive lifecycle callbacks used only by the interactive Cortex session
// routes. Headless engine callers can omit them and retain the old behavior.
export interface RunTurnControlCallbacks {
  onSessionIdentified?: (sessionId: string) => void;
  onSessionResumable?: (sessionId: string) => void;
  onNativeSteerReady?: (target: NativeSteerTarget) => void;
  onNativeSteerClosed?: (target?: NativeSteerTarget) => void;
  /** How many tool calls the provider has started and not yet answered. Absent for providers that do not report it. */
  onToolsInFlight?: (count: number) => void;
}

/** Host-derived provider transport setting. Renderer requests never supply tier ids. */
export type FastModeTurnConfig =
  | { provider: 'claude'; enabled: boolean }
  | { provider: 'codex'; serviceTier: string };

export interface RunTurnInput {
  /** Host-only provenance for write-once Cortex session metadata. */
  sessionMetadataOrigin?: import('@/lib/session-metadata/store').SessionMetadataOrigin;
  sessionId?: string;
  slug?: string;
  prompt: string;
  // Stable Cortex capability guidance that belongs in the provider's native
  // system/developer-instruction channel. Per-turn page state and other
  // untrusted runtime data must remain in `prompt`, not here.
  systemPrompt?: string;
  /** Claude only: host guidance derived from this message, kept out of `systemPrompt` to preserve its prompt cache. */
  turnGuidance?: string;
  /** Claude only: untrusted reference material retrieved for this message. */
  turnReference?: string;
  cwd?: string;
  model?: string;
  reasoning?: ReasoningLevel;
  /** Snapshotted by Cortex after final model/capability resolution. */
  fastMode?: FastModeTurnConfig;
  // Set ONLY by Cortex's own chat surfaces (new/existing session routes and error-fix).
  // ChatGPT Web models (`chatgpt-web/*`, GPT x Codex) are refused for every other caller,
  // including AG-UI bridges, App Store apps, council and voice delegation.
  chatGptWebAccess?: 'cortex-chat';
  // Called with each text chunk as the model streams it. Optional and additive:
  // runTurn still accumulates and returns the full reply, so callers that don't
  // pass it behave exactly as before.
  onDelta?: (delta: string) => void;
  // Called with each structured event (message boundaries, tool calls) as it
  // happens. Additive: engines that don't emit it behave as before.
  onEvent?: (event: TurnStreamEvent) => void;
  // Called when an interactive engine needs permission to escape the sandbox.
  // Omit for non-interactive callers, which keep legacy full-access behavior.
  // `signal` aborts when the request is answered elsewhere (another client of
  // the shared Codex daemon), so the prompt can be withdrawn.
  onApproval?: (req: ApprovalRequest, options?: ApprovalCallbackOptions) => Promise<ApprovalDecision>;
  // The UI's global permission setting for local sessions. 'full' runs without
  // permission prompts even when an approval callback is available.
  permissionMode?: PermissionMode;
  // Identifies the active streamed turn for approval callbacks that originate
  // outside the route process, such as Claude hook subprocesses.
  approvalTurnId?: string;
  approvalBaseUrl?: string;
  // Per-session opt-in for local desktop control. Default is false; when false
  // the engine process never sees the computer_control MCP server.
  computerControl?: boolean;
  // HUD turns explicitly opt into CuaDriver mutation. This only controls which
  // computer_use actions are advertised; the bridge and provider policy still
  // enforce their independent mutation gates.
  computerControlCuaMutation?: boolean;
  // Host-derived session identity for computer-use only. Providers never supply
  // this; it is signed before it reaches the MCP child.
  sessionIdentity?: CuaSessionIdentity;
  // Per-session opt-in for the vendored Obsidian skills (lib/obsidian-skills).
  // Default is false; when false the turn gets no Obsidian skills, sandbox
  // socket access, or vault guidance.
  obsidian?: boolean;
  /** Installed App Store MCP ids explicitly enabled for this session. */
  appMcps?: readonly string[];
  // Host-minted CRM grant for this exact session/turn. It is revoked when the
  // turn reaches a terminal state and expires after a crash ceiling.
  crm?: import('@/lib/comp-crm/mcp').CrmMcpTurnCapability | null;
  /** Host-minted transport capability for the Local Concierge workflow. This
   * never represents call/commit authority; those persist with the campaign. */
  concierge?: LocalConciergeMcpTurnCapability | null;
  // Explicit product scope for the Cortex Builder assistant. Ordinary sessions
  // never receive release-control tools merely because Builder is installed.
  cortexBuilder?: boolean;
  // Trusted, route-derived Cortex capability surface. When present, engines
  // attach the read-only capability-guide MCP; it exposes no arbitrary path or
  // URL and keeps detailed SKILL.md bodies out of the eager system prompt.
  cortexContext?: CortexCapabilityContext;
  /** Disable the provider's own browser surfaces for a host-routed turn. Codex
   * uses feature flags and Claude denies its built-in web/browser tools. */
  providerBrowserAccess?: 'default' | 'disabled';
  /** Host-only WhatsApp execution policy. Renderer/session routes never set it. */
  messengerPolicy?: {
    scope: 'contact' | 'company';
    readDirs?: readonly string[];
  };
  // Provider lifecycle hooks for conversation steering. `identified` may fire
  // before it is safe to kill a brand-new provider process; `resumable` is the
  // explicit safety boundary used by the turn controller.
  control?: RunTurnControlCallbacks;
  // A chat turn whose provider process may stay alive for the session's next turn
  // (Claude: lib/engines/claude-held-sessions.ts). Other callers run one-shot.
  holdProcess?: boolean;
  // Fires when the user explicitly stops the turn. The engine must kill its child
  // process and reject with an InterruptError so the /goal loop above stops too.
  // Distinct from a passive client disconnect, which lets the turn finish.
  signal?: AbortSignal;
}

export interface RunTurnResult {
  slug: string;
  sessionId: string;
  reply: string;
  // Effective primary model for this real provider invocation. Synthetic UI
  // replies that do not call an engine leave it unset.
  model?: string;
}

export type EngineGoalStatus = 'active' | 'paused' | 'blocked' | 'usage_limited' | 'budget_limited' | 'complete';

export interface EngineGoal {
  threadId: string;
  objective: string;
  status: EngineGoalStatus;
  tokenBudget?: number | null;
  tokensUsed?: number;
  timeUsedSeconds?: number;
  createdAt?: number;
  updatedAt?: number;
}

export interface Engine {
  kind: EngineKind;
  listProjects(): Project[];
  readSession(slug: string, sessionId: string, options?: ReadSessionOptions): Conversation;
  runTurn(input: RunTurnInput): Promise<RunTurnResult>;
  compactContext?(input: CompactContextInput): Promise<CompactContextResult>;
  getContextStatus?(input: ContextStatusInput): ContextStatus | null | Promise<ContextStatus | null>;
  getGoal?(sessionId: string): Promise<EngineGoal | null>;
  setGoal?(sessionId: string, objective: string, status?: EngineGoalStatus): Promise<EngineGoal>;
  updateGoalStatus?(sessionId: string, status: EngineGoalStatus): Promise<EngineGoal | null>;
  clearGoal?(sessionId: string): Promise<void>;
  getProjectDirectory?(slug: string): string | null;
  getSessionFilePath?(slug: string, sessionId: string): string | null;
  /** The whole-history JSONL to export when it differs from the live file (Codex history segments). */
  getSessionExportFilePath?(slug: string, sessionId: string): string | null;
  /** Canonical, session-owned files required to restore/resume this session.
   * Provider-global indexes are deliberately excluded. */
  getSessionArtifactPaths?(slug: string, sessionId: string): string[];
  /** Provider-native writer guard required before canonical artifacts move. */
  assertSessionLockable?(slug: string, sessionId: string): void | Promise<void>;
  deleteSession?(slug: string, sessionId: string): void;
}
