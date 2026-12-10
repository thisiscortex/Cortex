// The mini_app_* tools of the cortex MCP: everything the Mini app studio and
// the mini app toolbar can do, asked for in a chat. Reading is free. Anything
// that pushes, publishes, installs, replaces or deletes waits for the user's
// click on an approval card in that chat, in every permission mode; native
// steps keep the confirmation dialog Electron already shows.

import path from 'node:path';
import { requestMandatoryApproval } from '../approval-registry';
import { authStatus } from '../builder/auth';
import { getBuilderPassStatus, requireBuilderPass } from '../builder/builder-pass';
import { redact } from '../builder/core';
import { builderInstalled } from '../builder/guard';
import type { MiniAppRemovalPlan } from '../builder/mini-app-removal';
import { adoptMiniApp, createMiniApp, listMiniAppSources, parseMiniAppCreateInput, type MiniAppSource } from '../builder/mini-apps';
import { miniAppReleaseState, retryMiniAppWindows, startMiniAppRelease, stopMiniAppRelease } from '../builder/miniapps/release';
import { listMiniAppRepos, miniAppCandidate, preflightMiniApp, selectMiniAppRepo, syncMiniApp } from '../builder/miniapps/sync';
import { builderState } from '../builder/store';
import type { EngineKind } from '../engines/types';
import { listInstalledApps } from '../installed-apps/store';
import { MANAGE_ACTIONS, MiniAppAgentError, RELEASE_ACTIONS, releaseOptions, text, type ManageAction, type ReleaseAction } from './contract';
import { desktopMiniApp, notifyWorkspace } from './desktop';
import { createOperation, readOperation, updateOperation, type MiniAppOperation } from './operations';

export interface MiniAppTurn {
  turnId: string;
  sessionId: string;
  provider: EngineKind;
  slug?: string;
  providerSessionId?: string;
  isActive: () => boolean;
}

const JOB_TAIL_CHARS = 4_000;
const NATIVE_TIMEOUT_MS = 20 * 60_000;

function requireBuilder(): void {
  if (!builderInstalled()) throw new MiniAppAgentError('builder_not_installed', 'This needs the Cortex Builder add-on. Ask the user to install it from the App Store.', 409);
}

function sources(): Pick<MiniAppSource, 'key' | 'kind' | 'name' | 'path' | 'entry' | 'installedAppId' | 'updatedAt'>[] {
  const all = builderInstalled() ? listMiniAppSources() : listInstalledApps().map((app) => ({
    key: `app:${app.id}`, kind: 'installed' as const, name: app.title, path: path.dirname(app.source.path),
    entry: app.source.path, installedAppId: app.id, updatedAt: app.updatedAt,
  }));
  return all.map(({ key, kind, name, path: folder, entry, installedAppId, updatedAt }) => ({ key, kind, name, path: folder, entry, installedAppId, updatedAt }));
}

function sourceFor(value: unknown) {
  const key = text(value, 'key', 128);
  const found = sources().find((item) => item.key === key);
  if (!found) throw new MiniAppAgentError('mini_app_not_found', 'No mini app has that key. Call mini_app_list.', 404);
  return found;
}

function releaseView(key: string) {
  const state = miniAppReleaseState(key);
  const job = state.job && { ...state.job, tail: String(state.job.tail || '').slice(-JOB_TAIL_CHARS) };
  return { ...state, job };
}

function publicError(error: unknown): { code: string; message: string } {
  const raw = error as { code?: unknown; message?: unknown; checks?: unknown };
  return {
    code: typeof raw?.code === 'string' ? raw.code.toLowerCase() : 'mini_app_failed',
    message: redact(String(raw?.message || 'The mini app action failed.'), [builderState().auth?.accessToken]).slice(0, 800),
  };
}

async function approve(turn: MiniAppTurn, operation: MiniAppOperation, title: string, command: string, reason: string, body: string, appFolder: string): Promise<void> {
  const card = (pending: boolean) => notifyWorkspace({ type: 'approval', pending, sessionId: turn.providerSessionId ?? null, path: appFolder });
  await card(true);
  // A tool card prints only its reason, so what the action touches goes there too.
  const decision = await requestMandatoryApproval(turn.turnId, {
    kind: 'tool', title, command, reason: `${reason} (${body.replaceAll('\n', ' · ')})`, signature: `mini-app:${operation.id}`, source: 'provider-mcp',
  });
  await card(false);
  if (decision !== 'allow') throw new MiniAppAgentError('approval_denied', 'The user did not approve this action.', 403);
  if (!turn.isActive()) throw new MiniAppAgentError('turn_ended', 'The turn that asked has ended.', 403);
}

/** Runs past this request: the approval card, then the work. */
function start(turn: MiniAppTurn, action: string, run: (operation: MiniAppOperation) => Promise<unknown>) {
  const operation = createOperation(action, turn.sessionId);
  void (async () => {
    try {
      const result = await run(operation);
      if ((result as { cancelled?: boolean } | null)?.cancelled) throw new MiniAppAgentError('not_confirmed', 'The user cancelled the confirmation dialog. Nothing changed.');
      updateOperation(operation, { state: 'succeeded', result });
    } catch (error) {
      updateOperation(operation, { state: 'failed', error: publicError(error) });
    }
    await notifyWorkspace({ type: 'changed' });
  })();
  return { operationId: operation.id, state: operation.state, next: 'Call mini_app_operation with this id and waitMs until the state is succeeded or failed. Only succeeded means it happened.' };
}

async function release(turn: MiniAppTurn, args: Record<string, unknown>) {
  requireBuilder();
  const action = args.action as ReleaseAction;
  if (!RELEASE_ACTIONS.includes(action)) throw new MiniAppAgentError('invalid_request', `action must be one of ${RELEASE_ACTIONS.join(', ')}.`);
  const source = sourceFor(args.key);
  const options = releaseOptions(args);
  if (action === 'stop') {
    const result = await stopMiniAppRelease(source.key);
    await notifyWorkspace({ type: 'changed' });
    return result;
  }
  if (action === 'retry_windows') {
    await requireBuilderPass();
    return start(turn, action, async (operation) => {
      await approve(turn, operation, `Build the Windows installer of ${source.name} again?`, `cortex.mini_app_release retry_windows ${source.key}`,
        'It runs on GitHub Actions and uses the Actions minutes of your account.', `App: ${source.name}\nFolder: ${source.path}`, source.path);
      updateOperation(operation, { state: 'running' });
      return { job: retryMiniAppWindows(source.key) };
    });
  }
  if (action === 'sync') {
    const overwrite = args.overwriteRemote === true;
    const repo = miniAppReleaseState(source.key).repo;
    return start(turn, action, async (operation) => {
      await approve(turn, operation, `Push ${source.name} to GitHub?`, `cortex.mini_app_release sync ${source.key}`,
        overwrite ? 'This replaces the commits that are on GitHub. Builder keeps them on a backup branch.' : 'Builder writes its packaging files into the folder, commits, and pushes it to your GitHub.',
        `App: ${source.name}\nFolder: ${source.path}\nRepository: ${repo ?? 'a new private repository'}`, source.path);
      updateOperation(operation, { state: 'running' });
      return syncMiniApp(source.key, { overwriteRemote: overwrite });
    });
  }
  // publish: checked first, so the card names the exact release it allows.
  await requireBuilderPass();
  const checked = await preflightMiniApp(source.key, options);
  if (!checked.ok) return { ok: false, code: 'preflight_failed', checks: checked.checks.filter((check) => !check.ok) };
  const { candidate } = checked;
  return start(turn, action, async (operation) => {
    await approve(turn, operation, `Publish ${source.name} ${candidate.tag}?`, `cortex.mini_app_release publish ${source.key} ${candidate.tag}`,
      process.platform === 'win32' ? 'Builds the Windows x64 installer on this PC and publishes a GitHub release that people can download.' : 'Builds on this Mac and publishes a GitHub release that people can download.',
      `Repository: ${candidate.repo} (${candidate.private ? 'private' : 'public'})\nTag: ${candidate.tag}\nCommit: ${candidate.commit.slice(0, 12)}\n${process.platform === 'win32' ? 'Windows: x64 .exe, unsigned; no macOS DMG' : `macOS: ${options.macArch}${options.signed ? ', Developer ID signed' : ', unsigned'}${options.buildWindows ? '\nAlso: Windows installer on GitHub Actions' : ''}`}`, source.path);
    const now = await miniAppCandidate(source.key, options.kind);
    if (!now || now.tag !== candidate.tag || now.commit !== candidate.commit || now.repo !== candidate.repo) {
      throw new MiniAppAgentError('candidate_changed', 'The release changed while waiting for approval. Check it and ask again.', 409);
    }
    updateOperation(operation, { state: 'running' });
    const job = await startMiniAppRelease(source.key, options);
    return { started: true, tag: job.tag, commit: job.commit, next: 'The build is running: read mini_app_get until job.state is completed, error or stopped.' };
  });
}

/** Desktop actions and the IPC channel a click would use. `approval` is for those Electron does not confirm itself. */
const DESKTOP: Record<ManageAction, { channel: string; slow?: boolean; changes?: boolean; approval?: string }> = {
  open: { channel: 'installed-apps:open' },
  close: { channel: 'installed-apps:close-runs', changes: true },
  check_update: { channel: 'installed-apps:check-update' },
  update: { channel: 'installed-apps:update', slow: true, changes: true, approval: 'Replaces the installed app with the files now in its folder.' },
  run_status: { channel: 'installed-apps:run-states' },
  dev_status: { channel: 'installed-apps:dev-status' },
  dev_diagnostics: { channel: 'installed-apps:dev-diagnostics' },
  dev_start: { channel: 'installed-apps:dev-start', slow: true, changes: true },
  dev_restart: { channel: 'installed-apps:dev-restart', slow: true, changes: true },
  dev_stop: { channel: 'installed-apps:dev-stop', changes: true },
  prepare_runtime: { channel: 'installed-apps:prepare-runtime', slow: true, changes: true },
  install_dependencies: { channel: 'installed-apps:prepare-dependencies', slow: true, changes: true },
  build_status: { channel: 'installed-apps:artifact-status' },
  build: { channel: 'installed-apps:artifact-build', slow: true, changes: true },
  native_status: { channel: 'installed-apps:native-install-status' },
  install_native: { channel: 'installed-apps:native-install', slow: true, changes: true },
  set_permission: { channel: 'installed-apps:set-grant', slow: true, changes: true },
  uninstall: { channel: 'installed-apps:uninstall', slow: true, changes: true },
  delete: { channel: 'installed-apps:delete-app', slow: true, changes: true },
};

async function manage(turn: MiniAppTurn, args: Record<string, unknown>) {
  const action = args.action as ManageAction;
  if (!MANAGE_ACTIONS.includes(action)) throw new MiniAppAgentError('invalid_request', `action must be one of ${MANAGE_ACTIONS.join(', ')}.`);
  const source = sourceFor(args.key);
  const spec = DESKTOP[action];
  if (action !== 'delete' && !source.installedAppId) {
    throw new MiniAppAgentError('mini_app_not_installed', 'This app is not installed on this computer yet. Install it with mini_app_install first.', 409);
  }
  let input: unknown = action === 'delete' ? source.key : source.installedAppId;
  if (action === 'uninstall') input = { id: source.installedAppId };
  if (action === 'set_permission') {
    if (![1, 2, 3].includes(args.level as number)) throw new MiniAppAgentError('invalid_request', 'level must be 1, 2 or 3.');
    input = { id: source.installedAppId, level: args.level };
  }
  const run = (timeoutMs?: number) => desktopMiniApp(spec.channel, input, timeoutMs);
  if (!spec.slow) {
    const result = await run();
    if (spec.changes) await notifyWorkspace({ type: 'changed' });
    return { result };
  }
  return start(turn, action, async (operation) => {
    if (action === 'delete') {
      const plan = await desktopMiniApp<MiniAppRemovalPlan>('installed-apps:removal-plan', source.key);
      await approve(turn, operation, `Delete ${source.name}?`, `cortex.mini_app_manage delete ${source.key}`,
        plan.removesFolder ? 'The app is uninstalled and its folder moves to the Trash. Its chats are kept.' : 'The app is uninstalled. Its folder and chats are kept.',
        `App: ${source.name}\nFolder: ${plan.folder}`, source.path);
      updateOperation(operation, { state: 'running' });
      const result = await run(NATIVE_TIMEOUT_MS);
      await notifyWorkspace({ type: 'removed', entry: plan.entry });
      return result;
    } else if (spec.approval) {
      await approve(turn, operation, `${action[0].toUpperCase()}${action.slice(1)} ${source.name}?`, `cortex.mini_app_manage ${action} ${source.key}`, spec.approval, `App: ${source.name}\nFolder: ${source.path}`, source.path);
    }
    updateOperation(operation, { state: 'running' });
    return run(NATIVE_TIMEOUT_MS);
  });
}

function install(turn: MiniAppTurn, args: Record<string, unknown>) {
  const entry = text(args.path, 'path');
  if (!path.isAbsolute(entry) || !/\.html?$/i.test(entry)) throw new MiniAppAgentError('invalid_request', 'path must be the absolute path of the app’s HTML file.');
  if (!turn.slug || !turn.providerSessionId) throw new MiniAppAgentError('session_not_ready', 'This chat has no saved session yet. Try again in the next message.', 409);
  const title = typeof args.title === 'string' ? args.title.trim().slice(0, 80) : '';
  // Cortex rereads the transcript: only a chat that wrote or presented the file can install it.
  const current = { provider: turn.provider, slug: turn.slug, sessionId: turn.providerSessionId, path: entry, ...(title ? { title } : {}) };
  const known = builderInstalled() ? listMiniAppSources().find((item) => item.entry === entry)?.origin : null;
  return start(turn, 'install', async (operation) => {
    await approve(turn, operation, `Install ${title || path.basename(path.dirname(entry))} as an app?`, `cortex.mini_app_install ${entry}`,
      'Cortex copies a snapshot of this app and adds it to your apps. It starts with the lowest permission level.', `File: ${entry}`, path.dirname(entry));
    updateOperation(operation, { state: 'running' });
    try {
      return await desktopMiniApp('installed-apps:install', current, NATIVE_TIMEOUT_MS);
    } catch (error) {
      if ((error as { code?: string }).code !== 'installed_app_provenance_missing' || !known) throw error;
      return desktopMiniApp('installed-apps:install', { ...known, ...(title ? { title } : {}) }, NATIVE_TIMEOUT_MS);
    }
  });
}

export async function runMiniAppTool(turn: MiniAppTurn, tool: string, args: Record<string, unknown>): Promise<unknown> {
  try {
    switch (tool) {
      case 'mini_app_list': {
        const installed = builderInstalled();
        return {
          apps: sources(),
          builder: installed
            ? { installed, githubConnected: authStatus().connected, builderPass: await getBuilderPassStatus() }
            : { installed },
        };
      }
      case 'mini_app_get': {
        const source = sourceFor(args.key);
        return { app: source, ...(builderInstalled() ? { release: releaseView(source.key) } : {}) };
      }
      case 'mini_app_create': {
        requireBuilder();
        const created = createMiniApp(parseMiniAppCreateInput(args));
        await notifyWorkspace({ type: 'changed' });
        return { app: created.source, brief: created.prompt, next: 'Write the app in app.path following the brief, then offer to install or release it.' };
      }
      case 'mini_app_add': {
        requireBuilder();
        const adopted = adoptMiniApp(text(args.path, 'path'));
        if (!adopted.source) throw new MiniAppAgentError('mini_app_entry_missing', 'That folder has no app entry (index.html or cortex-miniapp.json) yet.', 409);
        await notifyWorkspace({ type: 'changed' });
        return adopted;
      }
      case 'mini_app_repositories': {
        requireBuilder();
        if (args.fullName === undefined) return listMiniAppRepos();
        const selected = await selectMiniAppRepo(sourceFor(args.key).key, args.fullName === 'new' ? null : text(args.fullName, 'fullName', 200));
        await notifyWorkspace({ type: 'changed' });
        return selected;
      }
      case 'mini_app_check': {
        requireBuilder();
        const { context: _context, ...result } = await preflightMiniApp(sourceFor(args.key).key, releaseOptions(args));
        return result;
      }
      case 'mini_app_release': return await release(turn, args);
      case 'mini_app_install': return install(turn, args);
      case 'mini_app_manage': return await manage(turn, args);
      case 'mini_app_operation': {
        const waitMs = Math.min(Math.max(Number(args.waitMs) || 0, 0), 25_000);
        const operation = await readOperation(text(args.operationId, 'operationId', 64), turn.sessionId, waitMs);
        if (!operation) throw new MiniAppAgentError('operation_not_found', 'That operation is unknown in this chat.', 404);
        const { sessionId: _sessionId, ...view } = operation;
        return { operation: view };
      }
      case 'mini_app_open_builder': {
        requireBuilder();
        const folder = args.key === undefined ? null : sourceFor(args.key).path;
        if (!await notifyWorkspace({ type: 'open-builder', path: folder })) throw new MiniAppAgentError('desktop_required', 'Opening Builder needs the Cortex desktop app.', 409);
        return { opened: true };
      }
      default: throw new MiniAppAgentError('unknown_tool', 'Unknown mini app tool.');
    }
  } catch (error) {
    if (error instanceof MiniAppAgentError) throw error;
    const safe = publicError(error);
    throw new MiniAppAgentError(safe.code, safe.message, 409);
  }
}
