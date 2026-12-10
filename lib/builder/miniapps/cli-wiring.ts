// A released mini app runs without Cortex, so its AI must reach the agent CLI
// through the vendored CLI SDK. This refuses, before anything is written, a
// project whose AI would silently stop working in the DMG.

import fs from 'node:fs';
import path from 'node:path';
import { inspectInstalledAppLlmIntegration } from '../../installed-apps/llm-integration';
import { MINI_APP_KIT_CLI_HOST, isOutdatedScaffold } from './kit';

const SKIP = new Set(['.git', '.github', 'node_modules', 'dist', 'dist-electron', 'dist-tauri', 'target', 'vendor']);
const SOURCE = /\.(?:html?|[cm]?[jt]sx?|vue|svelte)$/i;
const MAX_FILES = 2_000;
const MAX_FILE_BYTES = 1024 * 1024;

function sources(root: string): { file: string; text: string }[] {
  const found: { file: string; text: string }[] = [];
  const walk = (directory: string) => {
    for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
      if (found.length >= MAX_FILES) return;
      const target = path.join(directory, entry.name);
      if (entry.isDirectory()) { if (!SKIP.has(entry.name)) walk(target); continue; }
      if (!entry.isFile() || !SOURCE.test(entry.name) || fs.statSync(target).size > MAX_FILE_BYTES) continue;
      found.push({ file: path.relative(root, target).split(path.sep).join('/'), text: fs.readFileSync(target, 'utf8') });
    }
  };
  walk(root);
  return found;
}

/** What stops the app's AI from working without Cortex, or null. */
export function miniAppCliWiringProblem(dir: string): string | null {
  const all = sources(dir);
  const page = all.filter((source) => !source.file.startsWith('electron/'));
  const html = page.filter((source) => /\.html?$/i.test(source.file)).map((source) => source.text).join('\n');
  const scripts = page.filter((source) => !/\.html?$/i.test(source.file)).map((source) => source.text);
  const usesCli = page.some((source) => /\b(?:miniAppCli|connectCli)\b/.test(source.text));
  if (!usesCli) {
    return inspectInstalledAppLlmIntegration(html, scripts).usesCortexBridge
      ? 'The app gets its AI only from Cortex, which a released app does not have. Move it to the vendored CLI SDK: the page calls window.miniAppCli.request("run", { prompt }) instead of window.cortexApp.llm.invoke.'
      : null;
  }
  // The app's own shell: files Builder will write or bring up to date are fine.
  const keeps = (relative: string, marker: RegExp) => {
    const current = all.find((source) => source.file === relative)?.text;
    return current === undefined || isOutdatedScaffold(relative, current) || marker.test(current);
  };
  if (!fs.existsSync(path.join(dir, 'package.json'))) return null;
  const mainWired = keeps('electron/main.cjs', /cortex-cli|createCliAgent/)
    || all.some((source) => source.file.startsWith('electron/') && source.file !== MINI_APP_KIT_CLI_HOST && /createCliAgent|registerMiniAppCli/.test(source.text));
  if (!mainWired) return 'The page calls the CLI but electron/main.cjs does not serve it. Add require(\'./cortex-cli.cjs\').registerMiniAppCli() to the main process (Builder writes that file on sync).';
  if (!keeps('electron/preload.cjs', /miniAppCli/)) return 'The page calls window.miniAppCli but electron/preload.cjs does not expose it.';
  return null;
}
