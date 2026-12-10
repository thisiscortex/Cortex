import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { resolveAgentTurnConfig } from '../agent-models';
import { ChildTurnError, runChildTurn } from '../child-turn/run';
import { getEngine } from '../engines';
import type { EngineKind } from '../engines/types';
import { DEFAULT_LOCAL_SESSION_CWD } from '../paths';
import { requestSessionOpen, SessionOpenBridgeError } from '../session-open/bridge';
import { loadSettings } from '../settings';
import { ConversationMcpError, type Arguments } from './contract';

const REPLY_MAX_CHARS = 4000;

function resolveCwd(requested: unknown): string {
  if (requested === undefined) {
    fs.mkdirSync(DEFAULT_LOCAL_SESSION_CWD, { recursive: true });
    return DEFAULT_LOCAL_SESSION_CWD;
  }
  const cwd = path.resolve(String(requested));
  let isDirectory = false;
  try { isDirectory = fs.statSync(cwd).isDirectory(); } catch { /* reported below */ }
  if (!isDirectory) throw new ConversationMcpError('invalid_cwd', 'The session directory must be an existing directory.', 400);
  return cwd;
}

/**
 * Creates a brand-new local provider session in `cwd` and sends its first
 * message. The turn is read-only (`plan`): this tool never grants write or
 * command authority to a session the user has not yet seen. The session is a
 * normal `create`-origin session, so it appears in the history like any other.
 */
export async function createConversationSession(args: Arguments): Promise<Record<string, unknown>> {
  const provider = args.provider as EngineKind;
  const cwd = resolveCwd(args.cwd);
  const turnId = randomUUID();
  const controller = new AbortController();
  let result;
  try {
    result = await runChildTurn({
      provider, turnId, draftId: `draft:session-create:${turnId}`, label: 'Session created by Cortex tool', controller,
    }, async (child) => {
      const settings = loadSettings();
      const selection = await resolveAgentTurnConfig(provider, settings.agentModelByProvider[provider], settings.agentReasoningByProvider[provider]);
      child.begin();
      return getEngine(provider).runTurn({
        prompt: String(args.message),
        cwd,
        model: selection.model,
        reasoning: selection.reasoning,
        permissionMode: 'plan',
        computerControl: false,
        obsidian: false,
        providerBrowserAccess: 'disabled',
        sessionMetadataOrigin: { kind: 'create' },
        control: child.engineControl,
        signal: controller.signal,
      });
    });
  } catch (error) {
    if (error instanceof ChildTurnError) throw new ConversationMcpError(error.code, error.message, 409);
    throw new ConversationMcpError('session_create_failed', 'The new session turn failed. Check the provider login and try again.', 502);
  }
  const created = { provider, slug: result.slug, sessionId: result.sessionId, cwd };
  const reply = String(result.reply || '').slice(0, REPLY_MAX_CHARS);
  if (args.open === false) return { state: 'created', session: created, reply };
  try {
    await requestSessionOpen({ provider, slug: result.slug, sessionId: result.sessionId, surface: 'workspace' });
    return { state: 'created', opened: true, session: created, reply };
  } catch (error) {
    // The session exists and replied; only the visible surface failed. Never report that as a failed create.
    const code = error instanceof SessionOpenBridgeError ? error.code : 'session_open_failed';
    return { state: 'created', opened: false, openError: code, session: created, reply };
  }
}
