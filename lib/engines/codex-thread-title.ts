import fs from 'fs';
import os from 'os';
import path from 'path';
import { CODEX_SESSIONS_DIR, findCodexBin } from '@/lib/paths';
import {
  buildSessionTitlePrompt,
  parseGeneratedTitleReply,
  startSessionTitleJob,
  TITLE_SCHEMA,
  titlePromptText,
  type SessionTitleJob,
} from '@/lib/session-title-generation';
import { runAppServerTurn } from './codex-app-server';
import { codexThreadNames, invalidateCodexThreadNames } from './codex-thread-names';

/**
 * Generated thread titles, the way the Codex desktop app names a new chat.
 *
 * Codex's app (not its app-server) runs this on a new thread's first turn: an
 * ephemeral, read-only side thread on a small model at low effort, with a
 * structured `{ title, description }` output, then `thread/name/set`. Headless
 * turns Cortex starts get no name otherwise, so the sidebar falls back to the
 * first user message ("alive ?" instead of a real title). The prompt and job
 * lifecycle are shared with Claude in `lib/session-title-generation.ts`.
 */

/** Codex's default `ephemeralGenerationModel`; accounts without it use their default model. */
const TITLE_MODEL = 'gpt-6-luna';
const GENERATION_TIMEOUT_MS = 30_000;

let titleModelUnavailable = false;

async function runTitleTurn(prompt: string, cwd: string, model: string | undefined, signal?: AbortSignal): Promise<string> {
  const { reply } = await runAppServerTurn({
    binPath: findCodexBin(),
    cwd,
    prompt,
    model,
    reasoning: 'low',
    permissionMode: 'plan',
    ephemeral: true,
    outputSchema: TITLE_SCHEMA as unknown as Record<string, unknown>,
    timeoutMs: GENERATION_TIMEOUT_MS,
    extraConfig: [
      'web_search="disabled"',
      'features.multi_agent=false',
      'features.multi_agent_v2=false',
      'features.plugins=false',
      'features.hooks=false',
    ],
    signal,
  });
  return reply;
}

/** Generate a title for a new chat's first user message; null on any failure. */
export async function generateCodexThreadTitle(userText: string, signal?: AbortSignal): Promise<string | null> {
  const text = titlePromptText(userText);
  if (!text) return null;
  // An empty scratch directory keeps project AGENTS.md files out of the side thread.
  const cwd = fs.mkdtempSync(path.join(os.tmpdir(), 'cortex-thread-title-'));
  const prompt = buildSessionTitlePrompt(text);
  try {
    if (!titleModelUnavailable) {
      try {
        return parseGeneratedTitleReply(await runTitleTurn(prompt, cwd, TITLE_MODEL, signal));
      } catch (error) {
        if (signal?.aborted) return null;
        // Remember a missing model for this process; other failures retry next time.
        if (/model/i.test(error instanceof Error ? error.message : String(error))) titleModelUnavailable = true;
      }
    }
    return parseGeneratedTitleReply(await runTitleTurn(prompt, cwd, undefined, signal));
  } catch {
    return null;
  } finally {
    fs.rmSync(cwd, { recursive: true, force: true });
  }
}

/** Name a new Codex thread from its first message, after that turn ends, unless it already has a name. */
export function startCodexThreadTitleJob(
  userText: string,
  rename: (slug: string, sessionId: string, name: string) => Promise<void>,
  codexHome = path.dirname(CODEX_SESSIONS_DIR),
): SessionTitleJob {
  return startSessionTitleJob(userText, {
    label: 'codex-thread-title',
    generate: generateCodexThreadTitle,
    existingTitle: ({ sessionId }) => {
      invalidateCodexThreadNames();
      return codexThreadNames(codexHome).get(sessionId) ?? null;
    },
    rename,
  });
}
