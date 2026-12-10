import { execFile } from 'child_process';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { ensureClaudeLoginFresh } from '@/lib/claude-login-refresh';
import { scrubLocalConciergeProviderEnvironment } from '@/lib/local-concierge/mcp';
import { CLAUDE_NO_AUTO_UPDATE_ENV, findClaudeBin, PROJECTS_DIR } from '@/lib/paths';
import {
  buildSessionTitlePrompt,
  normalizeGeneratedTitle,
  startSessionTitleJob,
  TITLE_SCHEMA,
  titlePromptText,
  type SessionTitleJob,
} from '@/lib/session-title-generation';
import { cwdToSlug, readClaudeSessionTitleEntry } from '@/lib/sessions';

/**
 * Generated titles for new Cortex Claude chats, the way Claude Desktop names
 * one. Headless `claude -p` turns write no title, so without this the sidebar
 * shows the first message ("alive ?") for good.
 *
 * The side call is a one-shot `claude -p` on a small model with no tools, MCP
 * servers, settings, hooks or saved session, in an empty scratch directory.
 * The name lands as an `ai-title` entry, which a user rename still outranks.
 */

const TITLE_MODEL = 'haiku';
const GENERATION_TIMEOUT_MS = 30_000;
const OUTPUT_MAX_BYTES = 256 * 1024;

/** Parse `claude -p --output-format json --json-schema` output into a title. */
export function parseClaudeTitleOutput(stdout: string): string | null {
  try {
    const result = JSON.parse(stdout) as { is_error?: unknown; structured_output?: { title?: unknown } };
    if (result?.is_error === true) return null;
    return normalizeGeneratedTitle(result?.structured_output?.title);
  } catch {
    return null;
  }
}

function runTitleCall(prompt: string, cwd: string, signal: AbortSignal): Promise<string> {
  return new Promise((resolve, reject) => {
    const child = execFile(findClaudeBin(), [
      '-p', prompt,
      '--model', TITLE_MODEL,
      '--output-format', 'json',
      '--json-schema', JSON.stringify(TITLE_SCHEMA),
      '--no-session-persistence',
      '--strict-mcp-config',
      '--tools', '',
      '--setting-sources', '',
    ], {
      cwd,
      encoding: 'utf8',
      timeout: GENERATION_TIMEOUT_MS,
      maxBuffer: OUTPUT_MAX_BYTES,
      windowsHide: true,
      signal,
      env: scrubLocalConciergeProviderEnvironment({ ...process.env, ...CLAUDE_NO_AUTO_UPDATE_ENV }),
    }, (error, stdout) => (error ? reject(error) : resolve(stdout)));
    // An open stdin pipe makes `claude -p` wait for input before it starts.
    child.stdin?.end();
  });
}

/**
 * The CLI still creates an (empty) project directory, with an empty `memory`
 * folder, for the scratch cwd. rmdir removes only empty directories, so
 * anything the CLI did write is left alone.
 */
function removeEmptyScratchProject(cwd: string): void {
  const projectDir = path.join(PROJECTS_DIR, cwdToSlug(cwd));
  for (const dir of [path.join(projectDir, 'memory'), projectDir]) {
    try { fs.rmdirSync(dir); } catch { /* absent or not empty */ }
  }
}

/** Generate a title for a new chat's first user message; null on any failure. */
export async function generateClaudeSessionTitle(userText: string, signal: AbortSignal): Promise<string | null> {
  const text = titlePromptText(userText);
  if (!text) return null;
  // A stopped CLI can lose a rotated refresh token; renew first so this one never refreshes.
  await ensureClaudeLoginFresh();
  if (signal.aborted) return null;
  // The real path: the CLI names its project directory after the resolved cwd
  // (macOS tmpdir is a symlink into /private), and the cleanup must match it.
  const cwd = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'cortex-session-title-')));
  try {
    return parseClaudeTitleOutput(await runTitleCall(buildSessionTitlePrompt(text), cwd, signal));
  } catch {
    return null;
  } finally {
    fs.rmSync(cwd, { recursive: true, force: true });
    removeEmptyScratchProject(cwd);
  }
}

/** Name a new Claude session from its first message, after that turn ends, unless it already has a title. */
export function startClaudeSessionTitleJob(
  userText: string,
  rename: (slug: string, sessionId: string, name: string) => Promise<void>,
): SessionTitleJob {
  return startSessionTitleJob(userText, {
    label: 'claude-session-title',
    generate: generateClaudeSessionTitle,
    existingTitle: ({ slug, sessionId }) => readClaudeSessionTitleEntry(slug, sessionId),
    rename,
  });
}
