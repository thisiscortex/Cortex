'use strict';

// Native half of Settings > Storage. Everything that only Electron can do lives
// here; measuring and cleanup are in lib/storage/ behind /api/storage.

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const MAX_TEXT = 400;

function text(value, fallback) {
  return typeof value === 'string' && value.trim() && value.length <= MAX_TEXT ? value.trim() : fallback;
}

/**
 * No channel takes a path: Reveal takes a folder id and the cache clear only
 * touches Chromium's own HTTP/code caches. Cookies, local storage and the
 * Partitions folder (the signed-in web sessions) are never cleared.
 */
function registerStorageIpc({ ipcMain, shell, dialog, session, app, getWindow, isTrusted, isDev, stateDir }) {
  // The renderer names a folder by id only; the path is chosen here. Claude and
  // Codex keep their data in fixed homes (Cortex ignores an inherited CODEX_HOME).
  const folders = {
    cortex: () => app.getPath('userData'),
    // Cortex's state folder (~/.cortex-ai-sessions, or ~/.cortex-ai-sessions-w3i for W3I).
    state: () => stateDir,
    claude: () => path.join(os.homedir(), '.claude'),
    // Claude Desktop's own data (appData/Claude), not the CLI's ~/.claude.
    claudeDesktop: () => path.join(app.getPath('appData'), 'Claude'),
    codex: () => path.join(os.homedir(), '.codex'),
    // Codex Desktop's own data (appData/Codex), not the CLI's ~/.codex.
    codexDesktop: () => path.join(app.getPath('appData'), 'Codex'),
    // Installed App Store apps, inside the state folder.
    appstore: () => path.join(stateDir, 'appstore'),
    // Local model stores: Hugging Face's hub cache (honouring its env overrides) and Ollama's.
    modelsHf: () => process.env.HF_HUB_CACHE || path.join(process.env.HF_HOME || path.join(os.homedir(), '.cache', 'huggingface'), 'hub'),
    modelsOllama: () => process.env.OLLAMA_MODELS || path.join(os.homedir(), '.ollama'),
    // Other providers' own folders (Grok and Kimi honour their documented home overrides).
    grok: () => process.env.GROK_HOME || path.join(os.homedir(), '.grok'),
    kimi: () => process.env.KIMI_SHARE_DIR || path.join(os.homedir(), '.kimi'),
    // The system temp folder, where Cortex and the agents it runs leave scratch
    // folders: /tmp on macOS and Linux (what the user sees), os.tmpdir() on Windows.
    temp: () => (process.platform === 'win32' ? os.tmpdir() : '/tmp'),
    // Meta and Local run on an isolated Codex home inside the state folder.
    meta: () => path.join(stateDir, '.meta-model-api'),
    local: () => path.join(stateDir, '.local-llm'),
  };
  const existing = (id) => {
    try { return fs.statSync(folders[id]()).isDirectory(); } catch { return false; }
  };

  ipcMain.handle('storage:folders', async (event, ...args) => {
    if (args.length !== 0 || !isTrusted(event)) return { ids: [] };
    // The state folder's name differs per product, so the label gets it from here.
    const name = path.dirname(stateDir) === os.homedir() ? `~/${path.basename(stateDir)}` : path.basename(stateDir);
    return { ids: Object.keys(folders).filter(existing), stateName: name };
  });

  ipcMain.handle('storage:reveal', async (event, target) => {
    if (!isTrusted(event)) return false;
    const id = target === undefined ? 'cortex' : target;
    if (typeof id !== 'string' || !Object.prototype.hasOwnProperty.call(folders, id) || !existing(id)) return false;
    try {
      return (await shell.openPath(folders[id]())) === '';
    } catch { return false; }
  });

  let clearing = null;
  ipcMain.handle('storage:clear-cache-and-restart', async (event, options) => {
    if (!isTrusted(event)) return { ok: false, reason: 'forbidden' };
    if (clearing) return clearing;
    clearing = (async () => {
      const window = getWindow();
      const prompt = {
        type: 'question',
        message: text(options?.message, 'Clear cached web content and restart?'),
        detail: text(options?.detail, 'You stay signed in. Open conversations are kept; the app closes and reopens.'),
        buttons: [text(options?.cancel, 'Cancel'), text(options?.confirm, 'Clear and restart')],
        defaultId: 0,
        cancelId: 0,
        noLink: true,
      };
      const { response } = window && !window.isDestroyed()
        ? await dialog.showMessageBox(window, prompt)
        : await dialog.showMessageBox(prompt);
      if (response !== 1) return { ok: false, reason: 'cancelled' };
      try {
        await session.defaultSession.clearCache();
        await session.defaultSession.clearCodeCaches({});
      } catch {
        return { ok: false, reason: 'failed' };
      }
      // A development run is owned by scripts/electron-dev.js; relaunching Electron
      // alone would orphan it, so the cache is cleared and the user restarts.
      if (isDev) return { ok: true, restarted: false };
      app.relaunch();
      // app.quit(), never app.exit(): the before-quit interlocks must still drain.
      app.quit();
      return { ok: true, restarted: true };
    })().finally(() => { clearing = null; });
    return clearing;
  });
}

module.exports = { registerStorageIpc };
