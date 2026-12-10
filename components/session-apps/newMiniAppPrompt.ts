// The message that asks for a new mini app, from this conversation or in a new
// session. It is sent as an ordinary turn; its first words trigger Cortex's app-authoring guidance
// (lib/installed-apps/authoring-guidance), which owns the runtime contract.

import { SESSION_APPS_DIR, sessionAppFolder, sessionAppParent } from '../../lib/installed-apps/session-apps-dir';
import type { NewAppMode } from './useAppNavigation';

export { SESSION_APPS_DIR, sessionAppFolder };

export function miniAppFolderName(idea: string, suffix: string): string {
  const slug = idea.normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/đ/gi, 'd').toLowerCase()
    .split(/[^a-z0-9]+/).filter(Boolean).slice(0, 4).join('-').slice(0, 40);
  return `${slug || 'mini-app'}-${suffix}`;
}

/** The session folder a new app is written under: beside the current app, never inside it. */
export function newMiniAppBase(cwd: string): string {
  return sessionAppParent(cwd) ?? cwd;
}

/**
 * Where the new app will be written, as the dialog shows it. A Builder project
 * gets its folder name from the server, so only the folder holding it is known.
 */
export function newMiniAppLocation(mode: NewAppMode, cwd: string | undefined, folder: string): string {
  if (mode === 'project') return '~/Documents/Cortex Mini Apps/';
  if (!cwd) return `${SESSION_APPS_DIR}/${folder}/`;
  const base = mode === 'session' ? newMiniAppBase(cwd) : cwd;
  const separator = base.includes('\\') && !base.includes('/') ? '\\' : '/';
  const root = base.replace(/[\\/]+$/, '').replace(/^(?:\/Users|\/home)\/[^/]+(?=\/|$)/, '~');
  return [root, SESSION_APPS_DIR, folder, ''].join(separator);
}

/** How the new app runs: inside Cortex (web), or as its own Electron or Tauri desktop app. */
export type NewMiniAppRuntime = 'web' | 'electron' | 'tauri';

/** The sentence that asks for a native runtime; its runtime name triggers Cortex's native authoring guidance. */
export function newMiniAppRuntimeLine(runtime: NewMiniAppRuntime): string | null {
  if (runtime === 'electron') return 'Make it a native Electron desktop app using the Cortex native Mini App layout (index.html entry, package.json with cortex:build and cortex:run, bun.lock, electron/main.cjs).';
  if (runtime === 'tauri') return 'Make it a native Tauri desktop app using the Cortex native Mini App layout (index.html entry, package.json with cortex:build and cortex:run, bun.lock, src-tauri/).';
  return null;
}

export function newMiniAppPrompt({ idea, folder, fromConversation, runtime = 'web' }: { idea: string; folder: string; fromConversation: boolean; runtime?: NewMiniAppRuntime }): string {
  const native = newMiniAppRuntimeLine(runtime);
  return [
    `Build a mini app for Cortex${fromConversation ? ' from this conversation' : ''}: ${idea.trim() || 'turn the idea we have been discussing into an app'}`,
    '',
    `Write it in a new folder ./${SESSION_APPS_DIR}/${folder}/ inside the current folder, with index.html as the entry, using local assets only (no CDNs or remote assets).`,
    ...(native ? [native] : []),
    'Make it a polished app that fits a small desktop window (about 480x640) and resizes cleanly.',
    runtime === 'tauri'
      ? 'Keep app data in the app\'s own storage (localStorage/IndexedDB or a declared Tauri storage plugin).'
      : 'Keep app data in window.cortexApp.storage when it is available.',
    'When index.html is ready, link to it by its full path and tell me so I can preview it or use “Install as app”.',
  ].join('\n');
}
