import path from 'node:path';
import { PROJECTS_DIR } from '@/lib/paths';
import { hasActiveTurnForSession } from '@/lib/turn-control-registry';
import { desktopPermissionRegistry, type HookResult } from './desktop-permission-registry';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
/** Dialogs with their own Cortex UI or semantics; the hook never answers these. */
const UNHANDLED_TOOLS = /^(AskUserQuestion|ExitPlanMode|EnterPlanMode)$|ask_user_question/i;

export type HookOutcome = { status: 200; body: Record<string, unknown> } | { status: 204 };
const NONE: HookOutcome = { status: 204 };

function object(value: unknown): Record<string, unknown> | null {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : null;
}
/** The transcript must be this session's file inside the Claude projects store. */
export function transcriptBelongsToSession(transcriptPath: unknown, sessionId: string, projectsRoot = PROJECTS_DIR): boolean {
  if (typeof transcriptPath !== 'string' || transcriptPath.length > 1024 || transcriptPath.includes('\0')) return false;
  const resolved = path.resolve(transcriptPath);
  const root = path.resolve(projectsRoot) + path.sep;
  return resolved.startsWith(root) && path.basename(resolved) === `${sessionId}.jsonl`;
}

export async function handleDesktopHook(payload: unknown, options: {
  signal?: AbortSignal;
  registry?: ReturnType<typeof desktopPermissionRegistry>;
  isOwned?: (sessionId: string) => boolean;
  projectsRoot?: string;
} = {}): Promise<HookOutcome> {
  const input = object(payload);
  if (!input) return NONE;
  const sessionId = input.session_id;
  const event = input.hook_event_name;
  const toolName = input.tool_name;
  if (typeof sessionId !== 'string' || !UUID.test(sessionId) || typeof toolName !== 'string' || !toolName || toolName.length > 200
    || !transcriptBelongsToSession(input.transcript_path, sessionId, options.projectsRoot)) return NONE;
  const registry = options.registry ?? desktopPermissionRegistry();
  const isOwned = options.isOwned ?? ((id: string) => hasActiveTurnForSession('claude', id));
  const toolInput = object(input.tool_input) ?? {};

  if (event === 'PostToolUse' || event === 'PostToolUseFailure') {
    registry.resolveFromDesktop(sessionId, toolName, toolInput);
    return NONE;
  }
  if (event !== 'PermissionRequest' || UNHANDLED_TOOLS.test(toolName) || isOwned(sessionId)) return NONE;

  const registered = registry.register({
    sessionId, toolName, toolInput, cwd: typeof input.cwd === 'string' ? input.cwd.slice(0, 1024) : '',
    suggestions: Array.isArray(input.permission_suggestions) ? input.permission_suggestions.slice(0, 8) : [],
  });
  if (!registered) return NONE;
  const abort = () => registered.abandon();
  if (options.signal?.aborted) abort(); else options.signal?.addEventListener('abort', abort, { once: true });
  const result: HookResult = await registered.wait;
  options.signal?.removeEventListener('abort', abort);
  return result.kind === 'decision' ? { status: 200, body: result.body } : NONE;
}
