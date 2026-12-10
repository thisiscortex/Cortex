'use strict';
// Installs Cortex's Claude Desktop permission hook into the user's Claude settings.
// The hook only acts for Claude Desktop sessions and never blocks them: any failure
// produces no output, so Desktop's own permission card stays authoritative.
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');

const EVENTS = [
  ['PermissionRequest', 600],
  ['PostToolUse', 5],
  ['PostToolUseFailure', 5],
];
const HOOK_FILE = 'claude-desktop-permission-hook.sh';
const RUNTIME_FILE = 'claude-desktop-hook.env';
const DISABLED_FILE = 'claude-desktop-hook.disabled';

function buildHookScript(runtimeFile) {
  const quoted = `'${String(runtimeFile).replace(/'/g, `'\\''`)}'`;
  return `#!/bin/sh
# Managed by Cortex. Forwards Claude Desktop permission requests to the running Cortex app.
# Prints nothing (Desktop decides) unless Cortex returns a decision.
[ "$CLAUDE_CODE_ENTRYPOINT" = "claude-desktop" ] || exit 0
ENV_FILE="\${CORTEX_DESKTOP_HOOK_ENV:-}"
[ -n "$ENV_FILE" ] || ENV_FILE=${quoted}
[ -r "$ENV_FILE" ] || exit 0
URL=$(sed -n 's/^URL=//p' "$ENV_FILE" | head -n 1)
TOKEN=$(sed -n 's/^TOKEN=//p' "$ENV_FILE" | head -n 1)
case "$URL" in http://127.0.0.1:[0-9]*|http://localhost:[0-9]*) ;; *) exit 0 ;; esac
case "$TOKEN" in *[!0-9a-f]*|"") exit 0 ;; esac
[ \${#TOKEN} -eq 64 ] || exit 0
/usr/bin/curl -sf --max-time "\${CORTEX_DESKTOP_HOOK_MAX_TIME:-590}" -X POST \\
  -H "Authorization: Bearer $TOKEN" -H "Content-Type: application/json" \\
  --data-binary @- "$URL/api/external-session/claude-desktop/permission" 2>/dev/null
exit 0
`;
}

function dataDir(env = process.env) {
  return env.CORTEX_DATA_DIR || path.join(os.homedir(), '.cortex-ai-sessions');
}
function paths({ home = os.homedir(), env = process.env } = {}) {
  const data = env.CORTEX_DATA_DIR || path.join(home, '.cortex-ai-sessions');
  return {
    data, settings: path.join(home, '.claude', 'settings.json'),
    script: path.join(data, 'hooks', HOOK_FILE),
    runtime: path.join(data, RUNTIME_FILE), disabled: path.join(data, DISABLED_FILE),
  };
}
function atomicWrite(file, content, mode) {
  fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
  const temp = `${file}.${process.pid}.${crypto.randomBytes(4).toString('hex')}.tmp`;
  fs.writeFileSync(temp, content, { mode });
  fs.renameSync(temp, file);
}
function readSettings(file) {
  let raw;
  try { raw = fs.readFileSync(file, 'utf8'); } catch (error) {
    if (error.code === 'ENOENT') return { value: {}, raw: null };
    throw error;
  }
  const value = JSON.parse(raw);
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('Claude settings is not a JSON object.');
  return { value, raw };
}
const isOurs = (entry, script) => !!entry && Array.isArray(entry.hooks)
  && entry.hooks.some(hook => hook && hook.type === 'command' && hook.command === script);

function stripOurs(settings, script) {
  let changed = false;
  const hooks = settings.hooks && typeof settings.hooks === 'object' && !Array.isArray(settings.hooks) ? settings.hooks : null;
  if (!hooks) return false;
  for (const [event] of EVENTS) {
    if (!Array.isArray(hooks[event])) continue;
    const kept = [];
    for (const entry of hooks[event]) {
      if (!isOurs(entry, script)) { kept.push(entry); continue; }
      changed = true;
      const remaining = entry.hooks.filter(hook => !(hook && hook.type === 'command' && hook.command === script));
      if (remaining.length) kept.push({ ...entry, hooks: remaining });
    }
    if (kept.length) hooks[event] = kept; else delete hooks[event];
  }
  if (changed && !Object.keys(hooks).length) delete settings.hooks;
  return changed;
}

/** Idempotent. Aborts without touching anything when the settings file is not valid JSON. */
function installHook(options = {}) {
  const p = paths(options);
  const { value: settings, raw } = readSettings(p.settings);
  if (raw !== null) {
    const backup = `${p.settings}.cortex-backup`;
    if (!fs.existsSync(backup)) fs.writeFileSync(backup, raw, { mode: 0o600 });
  }
  atomicWrite(p.script, buildHookScript(p.runtime), 0o700);
  if (settings.hooks !== undefined && (typeof settings.hooks !== 'object' || !settings.hooks || Array.isArray(settings.hooks))) {
    throw new Error('Claude settings "hooks" is not an object.');
  }
  settings.hooks = settings.hooks || {};
  let changed = false;
  for (const [event, timeout] of EVENTS) {
    if (settings.hooks[event] !== undefined && !Array.isArray(settings.hooks[event])) throw new Error(`Claude settings hooks.${event} is not an array.`);
    const list = settings.hooks[event] = settings.hooks[event] || [];
    const existing = list.find(entry => isOurs(entry, p.script));
    const wanted = { type: 'command', command: p.script, timeout };
    if (!existing) { list.push({ hooks: [wanted] }); changed = true; continue; }
    const current = existing.hooks.find(hook => hook.command === p.script);
    if (current.timeout !== timeout) { current.timeout = timeout; changed = true; }
  }
  if (changed || raw === null) atomicWrite(p.settings, `${JSON.stringify(settings, null, 2)}\n`, 0o600);
  if (fs.existsSync(p.disabled)) fs.rmSync(p.disabled, { force: true });
  return { installed: true, changed };
}

/** Removes only Cortex's own entries and script; every other hook is preserved. */
function uninstallHook(options = {}) {
  const p = paths(options);
  let changed = false;
  try {
    const { value: settings } = readSettings(p.settings);
    if (stripOurs(settings, p.script)) {
      atomicWrite(p.settings, `${JSON.stringify(settings, null, 2)}\n`, 0o600);
      changed = true;
    }
  } catch (error) { if (error.code !== 'ENOENT') throw error; }
  fs.rmSync(p.script, { force: true });
  atomicWrite(p.disabled, 'disabled by the user\n', 0o600);
  return { installed: false, changed };
}

function hookStatus(options = {}) {
  const p = paths(options);
  let registered = false;
  try {
    const { value } = readSettings(p.settings);
    registered = EVENTS.every(([event]) => Array.isArray(value.hooks?.[event]) && value.hooks[event].some(entry => isOurs(entry, p.script)));
  } catch { /* an unreadable settings file reports as not installed */ }
  return { installed: registered && fs.existsSync(p.script), disabled: fs.existsSync(p.disabled) };
}

/** Called at startup: keeps the hook installed unless the user turned it off. */
function ensureHookInstalled(options = {}) {
  const p = paths(options);
  if (fs.existsSync(p.disabled)) return { installed: false, skipped: 'disabled' };
  try {
    const current = hookStatus(options);
    if (current.installed && fs.readFileSync(p.script, 'utf8') === buildHookScript(p.runtime)) return { installed: true, changed: false };
    return installHook(options);
  } catch (error) { return { installed: false, error: error instanceof Error ? error.message : String(error) }; }
}

function writeRuntimeFile({ url, token }, options = {}) {
  const p = paths(options);
  if (!/^http:\/\/(127\.0\.0\.1|localhost):\d+$/.test(url) || !/^[a-f0-9]{64}$/.test(token)) throw new Error('Invalid hook runtime file input.');
  atomicWrite(p.runtime, `URL=${url}\nTOKEN=${token}\n`, 0o600);
  return p.runtime;
}
function removeRuntimeFile(options = {}) {
  fs.rmSync(paths(options).runtime, { force: true });
}

module.exports = { buildHookScript, paths, installHook, uninstallHook, hookStatus, ensureHookInstalled, writeRuntimeFile, removeRuntimeFile, dataDir };
