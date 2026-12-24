/**
 * Which computer-control backend a session's agent drives. CUA stays the default.
 *  - cua:      Cortex's own CUA driver (accessibility tree).
 *  - deskdive: bundled DeskDive CLI (pixels, real mouse and keyboard).
 *  - openai:   Codex's own Computer Use plugin; Cortex adds no computer server.
 *  - skydive-reverse: external skyreverse binary (own WebRTC agent session);
 *    Cortex attaches one delegating MCP tool and never routes voice/audio.
 */
export const COMPUTER_BACKENDS = ['cua', 'deskdive', 'openai', 'skydive-reverse'] as const;
export type ComputerBackend = (typeof COMPUTER_BACKENDS)[number];
export const DEFAULT_COMPUTER_BACKEND: ComputerBackend = 'cua';

export function isComputerBackend(value: unknown): value is ComputerBackend {
  return typeof value === 'string' && (COMPUTER_BACKENDS as readonly string[]).includes(value);
}

export function normalizeComputerBackend(value: unknown): ComputerBackend {
  return isComputerBackend(value) ? value : DEFAULT_COMPUTER_BACKEND;
}

/** DeskDive is pixels only, so it needs a provider that reads images. */
const DESKDIVE_PROVIDERS: Record<string, boolean> = { claude: true, codex: true };

/** Skyreverse authenticates with the signed-in ChatGPT/Codex account, so only Codex sessions may pick it. */
const SKYDIVE_REVERSE_PROVIDERS: Record<string, boolean> = { codex: true };

/** The OpenAI plugin only exists inside Codex. */
const OPENAI_PROVIDERS: Record<string, boolean> = { codex: true };

/** Falls back to CUA whenever the provider cannot use the requested backend. */
export function effectiveComputerBackend(provider: string | undefined, requested: ComputerBackend): ComputerBackend {
  if (requested === 'deskdive') return provider !== undefined && DESKDIVE_PROVIDERS[provider] === true ? 'deskdive' : 'cua';
  if (requested === 'skydive-reverse') return provider !== undefined && SKYDIVE_REVERSE_PROVIDERS[provider] === true ? 'skydive-reverse' : 'cua';
  if (requested === 'openai') return provider !== undefined && OPENAI_PROVIDERS[provider] === true ? 'openai' : 'cua';
  return 'cua';
}

/**
 * Priority order for a session that never picked a backend (stored choice
 * absent): an entitled Codex account prefers Skyreverse, everything else
 * stays on CUA. Pass the stored value, or undefined when the row never
 * chose one; explicit stored choices always win, including explicit CUA.
 */
export function resolveBackendWithPriority(
  provider: string | undefined,
  stored: ComputerBackend | undefined,
  skyreverseEntitled: boolean,
): ComputerBackend {
  if (stored !== undefined) return effectiveComputerBackend(provider, stored);
  if (provider === 'codex' && skyreverseEntitled) return 'skydive-reverse';
  return 'cua';
}

/** Backends a provider may pick in the UI, in display order. */
export function computerBackendsFor(provider: string | undefined): ComputerBackend[] {
  const bridge = typeof window === 'undefined' ? undefined
    : (window as unknown as { claudeSessions?: { skyreverseAvailable?: boolean } }).claudeSessions;
  return COMPUTER_BACKENDS.filter((backend) =>
    (backend !== 'skydive-reverse' || bridge?.skyreverseAvailable !== false)
    && effectiveComputerBackend(provider, backend) === backend);
}

/** Codex plugins that bring their own computer control; off whenever Cortex supplies the backend. */
export const OPENAI_COMPUTER_PLUGIN_DISABLES: readonly string[] = [
  'plugins.computer-use@openai-bundled.enabled=false',
  'plugins.unified-computer-use@openai-bundled.enabled=false',
];

/** Tools the DeskDive MCP server advertises; host-trusted like computer_use. */
export const DESKDIVE_TOOL_NAMES: ReadonlySet<string> = new Set(['desktop_observe', 'desktop_act', 'desktop_act_batch', 'overlay_annotate', 'session_status']);

/**
 * Codex's `notify` hook launches the OpenAI Computer Use client after every turn,
 * which makes macOS ask to let Cortex control that app, and the dialog lands on top
 * of the screen the agent is driving. Cleared whenever Cortex supplies the backend.
 */
export const OPENAI_COMPUTER_NOTIFY_DISABLE = 'notify=[]';
