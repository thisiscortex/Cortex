import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { writePrivateStateFileInSharedDirectory } from '@/lib/private-state';
import { DEFAULT_SCHEDULE_PROMPT } from './schedule';
import { ReflexWorkspaceError } from './roles';
import type { ReflexWorkspaceRecord } from './store';

/**
 * Local trigger for an existing Reflex workspace, used by another app on this
 * computer (CallBot, for its trusted caller). It never leaves the machine: the
 * caller reads the address and token from a private file and posts to Cortex.
 */

export const REFLEX_TOKEN_HEADER = 'x-cortex-reflex-token';
const MAX_INSTRUCTION = 2000;

export function reflexEndpointFile(): string {
  const dir = process.env.CORTEX_DATA_DIR || path.join(os.homedir(), '.cortex-ai-sessions');
  return path.join(dir, 'reflex-trigger.json');
}

function readEndpoint(file: string): { url?: string; token?: string } {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return {}; }
}

/** Keeps the file pointing at the running app; the token survives restarts. */
export function publishReflexEndpoint(origin: string, file = reflexEndpointFile()): void {
  const url = `${origin}/api/reflex-workspace/trigger`;
  const current = readEndpoint(file);
  if (current.url === url && current.token) return;
  const token = current.token || crypto.randomBytes(32).toString('hex');
  writePrivateStateFileInSharedDirectory(file, `${JSON.stringify({ url, token })}\n`);
}

export function isReflexToken(value: string | null, file = reflexEndpointFile()): boolean {
  const token = readEndpoint(file).token;
  if (!token || !value) return false;
  const a = Buffer.from(value);
  const b = Buffer.from(token);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

/**
 * Without an instruction the Stimulus session is woken, so the Reflex runs as
 * STIMULUS.md configured it. With one, the Action session gets it directly.
 * Resolves once Cortex accepted the turn; the turn finishes in the background.
 */
export async function triggerReflexWorkspace(input: {
  origin: string;
  workspace: ReflexWorkspaceRecord;
  instruction?: unknown;
  /** Replaces the default message to the Stimulus session, for event sources. */
  prompt?: string;
  fetchImpl?: typeof fetch;
}): Promise<{ target: 'stimulus' | 'action' }> {
  const instruction = typeof input.instruction === 'string' ? input.instruction.trim() : '';
  if (instruction.length > MAX_INSTRUCTION) {
    throw new ReflexWorkspaceError(`The instruction can be at most ${MAX_INSTRUCTION} characters.`);
  }
  const target = instruction ? 'action' : 'stimulus';
  const { provider } = input.workspace;
  const ref = input.workspace.sessions[target];
  const route = `/api/session/${encodeURIComponent(ref.slug)}/${encodeURIComponent(ref.sessionId)}`;
  const response = await (input.fetchImpl ?? fetch)(`${input.origin}${route}?provider=${encodeURIComponent(provider)}`, {
    method: 'POST',
    headers: { Origin: input.origin, 'Content-Type': 'application/json', 'x-cortex-notification-owner': 'remote-resume' },
    body: JSON.stringify({ message: instruction || input.prompt || DEFAULT_SCHEDULE_PROMPT, provider }),
  });
  if (!response.ok) {
    const value = await response.json().catch(() => ({})) as { error?: unknown };
    throw new ReflexWorkspaceError(
      typeof value.error === 'string' && value.error ? value.error : `Cortex could not start the turn (${response.status}).`,
      response.status, 'reflex_trigger_failed',
    );
  }
  // Read the stream to its end so the turn is not cut off.
  void response.text().catch((error) => {
    console.warn('[reflex-workspace] triggered turn stream failed', error instanceof Error ? error.message : String(error));
  });
  return { target };
}
