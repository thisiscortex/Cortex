// "Ask the agent to fix": which release failures are the app's own code to
// repair, and the request that asks for it. Shared by the server (the check
// after the build) and the Builder studio, so it has no imports.

/** Starts every message of a failed check of the built app. */
export const MINI_APP_CHECK_FAILED = 'The built app failed its check';

const FIXABLE_SYNC_CODES = new Set(['MINI_APP_NOT_NATIVE', 'MINI_APP_PACKAGE_INVALID', 'MINI_APP_ENTRY_MISSING', 'MINI_APP_CORTEX_AI_ONLY']);

export function miniAppSyncFixable(errorCode: string | null): boolean {
  return errorCode !== null && FIXABLE_SYNC_CODES.has(errorCode);
}

export function miniAppCheckFixable(jobError: string | null | undefined): boolean {
  return Boolean(jobError?.startsWith(MINI_APP_CHECK_FAILED));
}

/** Sent to the agent as is. Its wording brings Cortex's Electron app-authoring guidance with it. */
export function miniAppFixPrompt(problem: string): string {
  return [
    'Convert this mini app into an Electron app in Cortex\'s native layout, so that Cortex Builder can release it. Keep its features and its data as they are.',
    '',
    'Cortex Builder reported:',
    problem.trim().slice(0, 2_000),
    '',
    'The release needs all of this:',
    '- index.html at the project root;',
    '- package.json with packageManager "bun@1.3.14", an exact Electron 45.x.y in devDependencies, main "electron/main.cjs", and the scripts cortex:build and cortex:run;',
    '- bun.lock as the only lockfile;',
    '- cortex:build writes dist/index.html and every file it loads into dist/;',
    '- electron/main.cjs opens dist/index.html, and the window shows the app without Cortex (window.cortexApp may be absent).',
    '',
    '- AI features, if any, run through the CLI SDK without Cortex: package.json dependencies has "@cortex/miniapp-cli-sdk": "file:vendor/miniapp-cli-sdk", electron/main.cjs calls require(\'./cortex-cli.cjs\').registerMiniAppCli(), the preload exposes window.miniAppCli, and the page calls window.miniAppCli.request("run", { prompt }).',
    '',
    'Builder writes vendor/miniapp-cli-sdk and electron/cortex-cli.cjs on sync.',
    'Do not edit those two, electron-builder.cortex.cjs or .github/workflows/cortex-release-windows.yml: Builder rewrites them. Tell me when it is ready so I can sync again.',
  ].join('\n');
}
