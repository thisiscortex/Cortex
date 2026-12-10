import fs from 'fs';
import path from 'path';
import { OPENBOT_SESSIONS_DIR } from './paths';

/**
 * Where a chat session about one bot lives, and what it needs to be told.
 *
 * Cortex Builder's own sessions are recognisable because they are rooted at a
 * real, fixed place on disk (~/CortexDev/Cortex-AI): the sidebar shows a
 * badge for a project at that path, and the system prompt gets a Builder hint
 * for free just by checking the cwd. This module is the same trick for
 * OpenBot. Clicking "Ask about this bot" roots the new session at
 * `<OPENBOT_SESSIONS_DIR>/<botId>` instead of Cortex's generic default
 * directory, so:
 *
 *  - it shows up in Finder as an actual folder named after the bot, not a
 *    hash;
 *  - the sidebar can recognise it and show a badge back to the bot (see
 *    isOpenbotWorkspaceProject in components/SessionsApp.tsx);
 *  - every message in the session — not just the first — gets a system-prompt
 *    reminder to use the openbot_* tools rather than Cortex's own browser,
 *    because the reminder is keyed off the cwd rather than off what the user
 *    happened to type.
 */

/**
 * Same rule the supervisor holds bot ids to (see isPlainBotId in
 * lib/openbot-client.ts). Duplicated rather than imported: openbot-client
 * pulls in the supervisor/computer HTTP client, which this module — reached
 * from the session-creation path on every new chat, OpenBot or not — has no
 * business depending on.
 */
const BOT_ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/;

export function isPlainBotId(value: unknown): value is string {
  return typeof value === 'string' && BOT_ID_PATTERN.test(value);
}

/** The directory a session about this bot should be rooted in. */
export function openbotSessionCwd(botId: string): string {
  if (!isPlainBotId(botId)) {
    throw new Error('That is not a usable bot id.');
  }
  return path.join(OPENBOT_SESSIONS_DIR, botId);
}

function readmeFor(botId: string): string {
  return [
    `# ${botId}`,
    '',
    `This folder is not the bot's files — those live in ${botId}'s own container,`,
    'under its own /workspace, reachable through the openbot_* tools. This folder',
    'exists only so a chat session about this bot has a real, recognisable home on',
    'disk instead of a generic one, the same way Cortex Builder roots its own',
    'sessions at a real checkout.',
    '',
    'Safe to delete. A new one is created the next time you click',
    '"Ask about this bot" from the OpenBot dashboard.',
    '',
  ].join('\n');
}

/**
 * Create the directory if it is not already there. Idempotent, and cheap
 * enough to call on every "Ask about this bot" click rather than caching
 * whether it already ran — the README is rewritten every time so it can never
 * drift from what this function currently says, and rewriting a few hundred
 * bytes is not a cost worth engineering around.
 */
export function ensureOpenbotSessionWorkspace(botId: string): string {
  const cwd = openbotSessionCwd(botId);
  fs.mkdirSync(cwd, { recursive: true });
  try {
    fs.writeFileSync(path.join(cwd, 'README.md'), readmeFor(botId));
  } catch {
    // A session can still be rooted here without the README; it is a courtesy
    // note for a human opening the folder, not something the session depends on.
  }
  return cwd;
}

/** Which bot a cwd is about, or null when it is not one of these directories. */
export function openbotBotIdForCwd(cwd: string | null | undefined): string | null {
  if (!cwd) return null;
  const resolved = path.resolve(cwd);
  const root = path.resolve(OPENBOT_SESSIONS_DIR);
  if (resolved === root || !resolved.startsWith(root + path.sep)) return null;
  // Exactly one segment below the root — <root>/<botId> — not something
  // nested further in, which would not be a bot this function knows about.
  const rest = resolved.slice(root.length + 1);
  if (rest.includes(path.sep)) return null;
  return isPlainBotId(rest) ? rest : null;
}

/**
 * The system-prompt reminder for a session rooted under one of these
 * directories, or null everywhere else.
 *
 * This is what actually fixes "the model used Cortex's own browser instead of
 * the bot's" — not the composer's prefilled text, which only ever covered the
 * first message and only if the user did not delete it. A hint tied to the
 * session's cwd applies to every turn for as long as the session lives.
 */
export function openbotWorkspaceSystemPromptHint(cwd: string | null | undefined): string | null {
  const botId = openbotBotIdForCwd(cwd);
  if (!botId) return null;
  return (
    `This session is about the OpenBot bot "${botId}". It has its own browser, files and shell, ` +
    `running in its own container, reachable ONLY through the openbot_* tools ` +
    `(openbot_open_page, openbot_page_elements, openbot_click, openbot_type, openbot_run_command, ` +
    `and the rest). Do not use Cortex's own browser tools (browser_navigate, browser_read, ` +
    `browser_act, browser_command) for anything about this bot — those act on a different browser ` +
    `entirely and will not touch "${botId}" or show the user anything happening in its container. ` +
    `If a tool call is refused, say what the refusal said rather than trying another way to do the ` +
    `same thing: this deployment's policy decided it on purpose.`
  );
}
