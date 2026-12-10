import { execFile } from 'node:child_process';
import type { ChatGptAppStatus } from './types';

/**
 * The ChatGPT desktop app (bundle com.openai.codex) hosts a dot's reminders
 * and scheduled tasks: they only fire while it runs, so a reminder set from
 * the phone stays silent until the app is opened. Cortex checks for it so the
 * Dots panel can say so and offer to open it. macOS only; elsewhere the status
 * is null and the UI says nothing.
 */

const BUNDLE_ID = 'com.openai.codex';
const RUNNING_TTL_MS = 5_000;
const INSTALLED_TTL_MS = 5 * 60_000;
const COMMAND_TIMEOUT_MS = 3_000;
const STATE_KEY = Symbol.for('cortex.dotsChatGptApp');

interface AppState {
  installed: { value: boolean; at: number } | null;
  running: { value: boolean; at: number } | null;
}

function state(): AppState {
  const root = globalThis as typeof globalThis & { [STATE_KEY]?: AppState };
  root[STATE_KEY] ||= { installed: null, running: null };
  return root[STATE_KEY]!;
}

function run(file: string, args: string[]): Promise<string> {
  return new Promise((resolve) => {
    execFile(file, args, { timeout: COMMAND_TIMEOUT_MS }, (error, stdout) => resolve(error ? '' : String(stdout)));
  });
}

async function isInstalled(): Promise<boolean> {
  const s = state();
  if (s.installed && Date.now() - s.installed.at < INSTALLED_TTL_MS) return s.installed.value;
  const found = await run('/usr/bin/mdfind', [`kMDItemCFBundleIdentifier == "${BUNDLE_ID}"`]);
  const value = found.trim().length > 0;
  s.installed = { value, at: Date.now() };
  return value;
}

async function isRunning(): Promise<boolean> {
  const s = state();
  if (s.running && Date.now() - s.running.at < RUNNING_TTL_MS) return s.running.value;
  // Prints `"pid"=1234` while the app runs, nothing otherwise.
  const out = await run('/usr/bin/lsappinfo', ['info', '-only', 'pid', '-app', BUNDLE_ID]);
  const value = /"pid"\s*=\s*\d+/.test(out);
  s.running = { value, at: Date.now() };
  return value;
}

export async function readChatGptAppStatus(): Promise<ChatGptAppStatus | null> {
  if (process.platform !== 'darwin') return null;
  const [installed, running] = await Promise.all([isInstalled(), isRunning()]);
  return { installed: installed || running, running };
}

/** Opens the ChatGPT app on its Dots screen (launching it if needed). */
export async function openChatGptApp(): Promise<boolean> {
  if (process.platform !== 'darwin') return false;
  const ok = await new Promise<boolean>((resolve) => {
    execFile('/usr/bin/open', ['-b', BUNDLE_ID, 'codex://dots'], { timeout: COMMAND_TIMEOUT_MS }, (error) => resolve(!error));
  });
  // The next status read should see the launch, not a cached "not running".
  state().running = null;
  return ok;
}
