import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { runNewSession } from './new-session';
import {
  REFLEX_ROLES,
  REFLEX_ROLE_TITLES,
  REFLEX_WORKSPACE_PROVIDERS,
  ReflexWorkspaceError,
  buildPrimingPrompt,
  buildSettingsPrompt,
  buildStimulusFile,
  STIMULUS_FILE_NAME,
  normalizeReflexWorkspaceName,
  reflexWorkspaceFolderName,
  reflexWorkspaceLabel,
  type ReflexRole,
  type ReflexSessionRef,
  type ReflexWorkspaceProvider,
} from './roles';
import { addReflexWorkspace, findReflexWorkspaceByName, type ReflexWorkspaceRecord } from './store';

const TURN_TIMEOUT_MS = 100_000;
const TITLE_WAIT_MS = 45_000;
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

async function loopback(origin: string, route: string, init: { method?: string; body?: unknown } = {}): Promise<Record<string, any>> {
  const response = await fetch(`${origin}${route}`, {
    method: init.method ?? 'GET',
    headers: { Origin: origin, ...(init.body === undefined ? {} : { 'Content-Type': 'application/json' }) },
    body: init.body === undefined ? undefined : JSON.stringify(init.body),
    cache: 'no-store',
    signal: AbortSignal.timeout(20_000),
  });
  const value = await response.json().catch(() => ({})) as Record<string, any>;
  if (!response.ok) throw new Error(typeof value.error === 'string' && value.error ? value.error : `The request failed (${response.status}).`);
  return value;
}

/**
 * The generated title of a first turn lands a little after the turn ends and
 * would replace a rename made too early, so wait until none is pending.
 */
async function waitForTitleJobs(origin: string, provider: string, sessionIds: string[]): Promise<void> {
  const query = sessionIds.map((id) => `id=${encodeURIComponent(id)}`).join('&');
  const deadline = Date.now() + TITLE_WAIT_MS;
  while (Date.now() < deadline) {
    try {
      const status = await loopback(origin, `/api/session/title-pending?provider=${encodeURIComponent(provider)}&${query}`);
      if (!Array.isArray(status.pending) || status.pending.length === 0) return;
    } catch { return; }
    await sleep(1500);
  }
}

async function nameSessions(origin: string, record: ReflexWorkspaceRecord): Promise<void> {
  await waitForTitleJobs(origin, record.provider, REFLEX_ROLES.map((role) => record.sessions[role].sessionId));
  for (const role of REFLEX_ROLES) {
    const ref = record.sessions[role];
    try {
      await loopback(origin, `/api/session/${encodeURIComponent(ref.slug)}/${encodeURIComponent(ref.sessionId)}/name`, {
        method: 'PUT',
        body: { provider: record.provider, name: REFLEX_ROLE_TITLES[role] },
      });
    } catch (error) {
      // The role icon still marks the row; a failed rename only leaves the generated title.
      console.warn('[reflex-workspace] could not rename a session', { role, error: error instanceof Error ? error.message : String(error) });
    }
  }
}

export interface CreateReflexWorkspaceInput {
  origin: string;
  provider: unknown;
  name: unknown;
  /** Parent of the workspace folder. Required: the user always picks it, there is no default. */
  baseDir: string;
}

/**
 * Creates the folder and its three sessions. The stimulus and action sessions
 * come first so the settings session can be told both ids in its first message.
 * The record is saved only once all three exist, so a failure leaves nothing
 * half-linked (the sessions already started stay as ordinary ones in the folder).
 */
export async function createReflexWorkspace(input: CreateReflexWorkspaceInput): Promise<ReflexWorkspaceRecord> {
  if (!input.baseDir || !path.isAbsolute(input.baseDir)) {
    throw new ReflexWorkspaceError('Choose a folder for the workspace.', 400, 'reflex_folder_required');
  }
  const name = normalizeReflexWorkspaceName(input.name);
  const provider = String(input.provider ?? '') as ReflexWorkspaceProvider;
  if (!(REFLEX_WORKSPACE_PROVIDERS as readonly string[]).includes(provider)) {
    throw new ReflexWorkspaceError('Cortex Reflex works with Claude, Codex or Local.');
  }
  if (findReflexWorkspaceByName(name)) {
    throw new ReflexWorkspaceError(`A Reflex workspace named "${name}" already exists.`, 409, 'reflex_workspace_exists');
  }
  const active = ((await loopback(input.origin, '/api/bot/auto-reply-default')).active ?? []) as string[];
  if (!active.includes(provider)) {
    throw new ReflexWorkspaceError(`${provider} is not signed in. Sign in first; nothing was created.`, 409, 'provider_not_signed_in');
  }

  const cwd = path.join(input.baseDir, reflexWorkspaceFolderName(name));
  fs.mkdirSync(cwd, { recursive: true });

  const run = (message: string) => runNewSession({ origin: input.origin, provider, cwd, message, timeoutMs: TURN_TIMEOUT_MS });
  const [stimulus, action] = await Promise.all([
    run(buildPrimingPrompt('stimulus', name)),
    run(buildPrimingPrompt('action', name)),
  ]);
  const ref = (value: { sessionId: string; slug: string }): ReflexSessionRef => ({ sessionId: value.sessionId, slug: value.slug });
  try {
    // Never overwrite: a reused folder may already hold the user's own file.
    fs.writeFileSync(path.join(cwd, STIMULUS_FILE_NAME), buildStimulusFile({ name, provider, action: ref(action) }), { flag: 'wx' });
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
  }
  const settings = await run(buildSettingsPrompt({ name, provider, folder: cwd, action: ref(action), stimulus: ref(stimulus) }));

  const sessions: Record<ReflexRole, ReflexSessionRef> = { settings: ref(settings), stimulus: ref(stimulus), action: ref(action) };
  const record: ReflexWorkspaceRecord = {
    id: randomUUID(), name, provider, cwd, slug: settings.slug, createdAt: new Date().toISOString(), sessions,
  };
  addReflexWorkspace(record);

  try {
    await loopback(input.origin, `/api/projects/${encodeURIComponent(record.slug)}/name`, {
      method: 'PUT',
      body: { provider, name: reflexWorkspaceLabel(name) },
    });
  } catch (error) {
    console.warn('[reflex-workspace] could not name the folder', error instanceof Error ? error.message : String(error));
  }
  void nameSessions(input.origin, record);
  return record;
}
