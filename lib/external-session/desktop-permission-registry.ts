import { createHash, randomUUID } from 'node:crypto';

export type HookDecision = 'allow' | 'deny' | 'allow_always';
export type HookResult = { kind: 'decision'; body: Record<string, unknown> } | { kind: 'none' };
type State = 'pending' | 'answered_cortex' | 'answered_desktop' | 'expired';

export interface HookPermissionInput {
  sessionId: string;
  toolName: string;
  toolInput: Record<string, unknown>;
  cwd: string;
  suggestions: unknown[];
}
export interface HookPermissionView {
  id: string;
  kind: 'command' | 'tool';
  toolName: string;
  target?: string;
  title: string;
  command?: string;
  reason?: string;
  decisions: HookDecision[];
}
interface Entry extends HookPermissionInput {
  id: string; fingerprint: string; createdAt: number; state: State; idleReads: number;
  settle: (result: HookResult) => void;
}

const MAX_PENDING = 64;
const MAX_PER_SESSION = 8;
export const HOOK_WAIT_MS = 300_000;

function canonical(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`;
  if (value && typeof value === 'object') {
    return `{${Object.keys(value).sort().map(key => `${JSON.stringify(key)}:${canonical((value as Record<string, unknown>)[key])}`).join(',')}}`;
  }
  return JSON.stringify(value) ?? 'null';
}
export function permissionFingerprint(toolName: string, toolInput: unknown): string {
  return createHash('sha256').update(`${toolName}\0${canonical(toolInput)}`).digest('hex');
}

/** Only the addRules suggestions the CLI itself produced may become a saved rule. */
export function alwaysAllowRules(suggestions: unknown[]): Record<string, unknown>[] {
  return suggestions.filter((value): value is Record<string, unknown> => {
    const item = value as Record<string, unknown> | null;
    return !!item && typeof item === 'object' && item.type === 'addRules' && item.behavior === 'allow'
      && typeof item.destination === 'string' && Array.isArray(item.rules) && item.rules.length > 0
      && item.rules.every((rule: unknown) => {
        const entry = rule as Record<string, unknown> | null;
        return !!entry && typeof entry.toolName === 'string' && (entry.ruleContent === undefined || typeof entry.ruleContent === 'string');
      });
  });
}

export function hookResponse(decision: HookDecision, suggestions: unknown[]): Record<string, unknown> {
  const inner: Record<string, unknown> = { behavior: decision === 'deny' ? 'deny' : 'allow' };
  if (decision === 'allow_always') inner.updatedPermissions = alwaysAllowRules(suggestions);
  return { hookSpecificOutput: { hookEventName: 'PermissionRequest', decision: inner } };
}

export function createDesktopPermissionRegistry(now: () => number = Date.now) {
  const entries = new Map<string, Entry>();
  const live = (sessionId?: string) => [...entries.values()].filter(entry => entry.state === 'pending'
    && (sessionId === undefined || entry.sessionId === sessionId));
  const finish = (entry: Entry, state: State, result: HookResult) => {
    if (entry.state !== 'pending') return false;
    entry.state = state; entry.settle(result); entries.delete(entry.id);
    return true;
  };

  function register(input: HookPermissionInput): { id: string; wait: Promise<HookResult>; abandon: () => void } | null {
    if (entries.size >= MAX_PENDING || live(input.sessionId).length >= MAX_PER_SESSION) return null;
    let settle: (result: HookResult) => void = () => undefined;
    const wait = new Promise<HookResult>(resolve => { settle = resolve; });
    const entry: Entry = { ...input, id: randomUUID(), fingerprint: permissionFingerprint(input.toolName, input.toolInput),
      createdAt: now(), state: 'pending', idleReads: 0, settle };
    entries.set(entry.id, entry);
    const timer = setTimeout(() => finish(entry, 'expired', { kind: 'none' }), HOOK_WAIT_MS);
    timer.unref?.();
    void wait.then(() => clearTimeout(timer));
    return { id: entry.id, wait, abandon: () => { finish(entry, 'expired', { kind: 'none' }); } };
  }

  /** Cortex user decision. 'stale' means no hook is still waiting for it. */
  function decide(sessionId: string, id: string, decision: HookDecision): 'delivered' | 'stale' | 'unavailable' {
    const entry = entries.get(id);
    if (!entry || entry.sessionId !== sessionId || entry.state !== 'pending') return 'stale';
    if (decision === 'allow_always' && !alwaysAllowRules(entry.suggestions).length) return 'unavailable';
    return finish(entry, 'answered_cortex', { kind: 'decision', body: hookResponse(decision, entry.suggestions) })
      ? 'delivered' : 'stale';
  }

  /** The tool finished (or failed) in Desktop, so any card for it was answered there. */
  function resolveFromDesktop(sessionId: string, toolName: string, toolInput: unknown): number {
    const candidates = live(sessionId).filter(entry => entry.toolName === toolName);
    const fingerprint = permissionFingerprint(toolName, toolInput);
    let matched = candidates.filter(entry => entry.fingerprint === fingerprint);
    if (!matched.length && candidates.length === 1) matched = candidates;
    matched.sort((a, b) => a.createdAt - b.createdAt);
    const entry = matched[0];
    return entry && finish(entry, 'answered_desktop', { kind: 'none' }) ? 1 : 0;
  }

  /**
   * A native read that shows no permission card for a settled window means the
   * user answered in Desktop. Two consecutive idle reads on an entry older than
   * two seconds are required, so a card that has not rendered yet is not mistaken
   * for an answered one. Resolving early only hands the decision back to Desktop.
   */
  function observeNativeIdle(sessionId: string, cardVisible: boolean): number {
    let resolved = 0;
    for (const entry of live(sessionId)) {
      if (cardVisible) { entry.idleReads = 0; continue; }
      if (now() - entry.createdAt < 2000) continue;
      if (++entry.idleReads >= 2 && finish(entry, 'answered_desktop', { kind: 'none' })) resolved++;
    }
    return resolved;
  }

  function pendingFor(sessionId: string): HookPermissionView | null {
    const entry = live(sessionId).sort((a, b) => a.createdAt - b.createdAt)[0];
    if (!entry) return null;
    const command = typeof entry.toolInput.command === 'string' ? entry.toolInput.command.slice(0, 8000) : undefined;
    const reason = typeof entry.toolInput.description === 'string' ? entry.toolInput.description.slice(0, 1000) : undefined;
    const path = entry.toolInput.file_path ?? entry.toolInput.path ?? entry.toolInput.url;
    const isCommand = entry.toolName === 'Bash' && !!command;
    return {
      id: entry.id, kind: isCommand ? 'command' : 'tool', toolName: entry.toolName,
      target: typeof path === 'string' ? path.slice(0, 300) : undefined,
      title: isCommand ? 'Claude Desktop wants to run a command'
        : `Claude Desktop wants to use ${entry.toolName}${typeof path === 'string' ? `: ${path.slice(0, 300)}` : ''}`,
      command: isCommand ? command : undefined, reason,
      decisions: alwaysAllowRules(entry.suggestions).length ? ['allow', 'allow_always', 'deny'] : ['allow', 'deny'],
    };
  }

  const size = () => entries.size;
  return { register, decide, resolveFromDesktop, observeNativeIdle, pendingFor, size };
}

declare global { var __cortexDesktopPermissionRegistry: ReturnType<typeof createDesktopPermissionRegistry> | undefined; }
export function desktopPermissionRegistry() {
  return globalThis.__cortexDesktopPermissionRegistry ??= createDesktopPermissionRegistry();
}
