// Isolation for auto-reply turns. Anyone who can message the owner's account
// talks to these turns, so by default a turn must not reach the owner's files,
// the other contacts' transcripts, the owner's memories or the owner's MCP
// servers. The owner can grant full access per messenger in settings.
//
// Two shapes:
// - chat: a conversation. No MCP, no memory, no writes. When the contact's own
//   folder or the shared knowledge folder holds files (./contact-space), the
//   turn may read those two folders and nothing else; otherwise it has no
//   file or shell tool at all.
// - workspace: the accountant. It must read receipts and edit its ledger, so it
//   keeps file tools, confined to its own company directory: one group cannot
//   read another group's files or anything else on the machine.
//
// Codex: `--ignore-user-config` drops the owner's MCP servers, plugins and
// project trust; a permission profile then limits what the shell can read and
// write (macOS Seatbelt / Linux Landlock). A plain `--sandbox read-only` is not
// enough: it blocks writes only, reads still reach the whole disk.
// Claude: `--restricted` confines the file tools to the working directory and
// ignores the owner's settings files; `--strict-mcp-config` skips MCP servers;
// the env turns off auto-memory and CLAUDE.md files.
const fs = require('fs');
const os = require('os');
const path = require('path');

const ACCOUNTANT_CLAUDE_TOOLS = 'Read,Write,Edit,Grep,Glob';
const READ_ONLY_CLAUDE_TOOLS = 'Read,Grep,Glob';

// Temporary folders hold other programs' files; `:minimal` would let a shell
// read them, so they are closed explicitly.
function temporaryDirs() {
  const dirs = new Set(['/tmp', '/private/tmp', '/var/folders', '/private/var/folders']);
  try { dirs.add(fs.realpathSync(os.tmpdir())); } catch { /* keep the fixed list */ }
  return [...dirs];
}

// Features that would hand the turn a capability beyond a reply: apps and
// plugins (connectors), browser and computer control, sub-agents, images.
const CODEX_DISABLED_FEATURES = [
  'apps',
  'plugins',
  'browser_use',
  'browser_use_external',
  'computer_use',
  'in_app_browser',
  'multi_agent',
  'image_generation',
  'memories',
  'hooks',
];

// The owner's model choice survives `--ignore-user-config`; only plain
// top-level string keys are carried, never tables (MCP servers, providers).
const CARRIED_CODEX_KEYS = ['model', 'model_reasoning_effort', 'service_tier'];

function codexHome() {
  return process.env.CODEX_HOME || path.join(os.homedir(), '.codex');
}

function readCarriedCodexConfig(configFile = path.join(codexHome(), 'config.toml')) {
  let text;
  try { text = fs.readFileSync(configFile, 'utf8'); } catch { return []; }
  const topLevel = text.split(/^\s*\[/m)[0];
  const args = [];
  for (const key of CARRIED_CODEX_KEYS) {
    const match = new RegExp(`^${key}\\s*=\\s*"([^"\\\\\\n]*)"\\s*(?:#.*)?$`, 'm').exec(topLevel);
    if (match && /^[\w.:\-/]+$/.test(match[1])) args.push('-c', `${key}=${JSON.stringify(match[1])}`);
  }
  return args;
}

// Codex runs its own helpers (the instruction loader, the shell) under the
// profile, so the directories holding the Codex binary must stay readable.
function codexBinaryDirs(codexBin) {
  const dirs = new Set();
  const add = (dir) => { if (dir && dir !== path.parse(dir).root) dirs.add(dir); };
  if (codexBin && path.isAbsolute(codexBin)) {
    // Every hop of a symlink chain (~/.local/bin/codex -> .../current/bin/codex
    // -> .../releases/<v>/bin/codex) is resolved under the profile, and each
    // hop's package root (two levels up) holds the binary's resources.
    // A link can sit in any component (`standalone/current`), and reading a
    // link needs its parent directory, so each linked component's parent is
    // added and its target followed.
    const visit = (target, depth) => {
      if (depth > 8) return;
      add(path.dirname(target));
      const parts = target.split(path.sep);
      for (let i = 2; i <= parts.length; i += 1) {
        const prefix = parts.slice(0, i).join(path.sep);
        let link = null;
        try { if (fs.lstatSync(prefix).isSymbolicLink()) link = fs.readlinkSync(prefix); } catch { return; }
        if (link === null) continue;
        add(path.dirname(prefix));
        visit(path.join(path.resolve(path.dirname(prefix), link), ...parts.slice(i)), depth + 1);
        return;
      }
    };
    visit(codexBin, 0);
    try {
      const real = fs.realpathSync(codexBin);
      add(path.dirname(real));
      add(path.dirname(path.dirname(real)));
    } catch { /* missing binary: the spawn reports it */ }
  }
  // The home directory itself must never become readable through this list.
  const home = os.homedir();
  return [...dirs].filter((dir) => dir !== home && dir.startsWith(path.sep));
}

function tomlKey(value) {
  return JSON.stringify(value);
}

function codexProfileArgs({ codexBin, workspaceAccess, readDirs = [] }) {
  const entries = [
    `${tomlKey(':minimal')}="read"`,
    `${tomlKey(':project_roots')}={${tomlKey('.')}=${JSON.stringify(workspaceAccess)}}`,
    ...codexBinaryDirs(codexBin).map((dir) => `${tomlKey(dir)}="read"`),
    ...readDirs.filter((dir) => path.isAbsolute(dir)).map((dir) => `${tomlKey(dir)}="read"`),
    ...temporaryDirs().map((dir) => `${tomlKey(dir)}="none"`),
  ];
  return [
    '-c', 'default_permissions="cortex_autoreply"',
    '-c', `permissions.cortex_autoreply.filesystem={${entries.join(',')}}`,
  ];
}

/**
 * Codex options that replace `--sandbox workspace-write` for one turn.
 * `canRead` gives a chat turn a shell that can only read its run directory and
 * `readDirs`; Windows has no filesystem profile, so there it never gets one.
 * @param {{ fullAccess: boolean, mode: 'chat'|'workspace', codexBin: string, platform?: string, configFile?: string, readDirs?: string[], canRead?: boolean }} opts
 */
function codexIsolationArgs({ fullAccess, mode, codexBin, platform = process.platform, configFile, readDirs = [], canRead = false }) {
  if (fullAccess) return ['--sandbox', 'workspace-write'];
  const chatShell = mode === 'chat' && canRead && platform !== 'win32';
  const windowsWorkspace = platform === 'win32' && mode === 'workspace';
  const noShell = (mode === 'chat' && !chatShell) || windowsWorkspace;
  const features = [...CODEX_DISABLED_FEATURES, ...(noShell ? ['shell_tool', 'unified_exec'] : [])];
  const common = [
    '--ignore-user-config',
    ...readCarriedCodexConfig(configFile),
    ...features.flatMap((feature) => ['--disable', feature]),
    '-c', 'web_search="disabled"',
  ];
  // Windows has no filesystem profile. Both shapes lose shell access and use a
  // read-only sandbox; the Accountant caller fails closed before invoking Codex.
  if (platform === 'win32') {
    return [...common, '--sandbox', mode === 'chat' || windowsWorkspace ? 'read-only' : 'workspace-write'];
  }
  // The run directory is its own project. Otherwise Codex walks up looking for
  // AGENTS.md, and when a parent is a repository the profile denies, it fails.
  return [...common, '-c', 'project_root_markers=[]', ...codexProfileArgs({
    codexBin,
    workspaceAccess: mode === 'chat' ? 'read' : 'write',
    readDirs: chatShell ? readDirs : [],
  })];
}

const claudeHelp = new Map();
function claudeHelpText(claudeBin) {
  if (claudeHelp.has(claudeBin)) return claudeHelp.get(claudeBin);
  let text = '';
  try {
    text = require('child_process').execFileSync(claudeBin, ['--help'], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
      timeout: 10000,
      env: { ...process.env, DISABLE_AUTOUPDATER: '1' },
    });
  } catch { /* unknown CLI: probe flags as absent */ }
  claudeHelp.set(claudeBin, text);
  return text;
}

function claudeSupports(claudeBin, flag) {
  return claudeHelpText(claudeBin).includes(flag);
}

/**
 * Claude options and env for one turn. `degraded` is true when the CLI is too
 * old for `--restricted`, so file reads could not be confined (the accountant
 * then runs unconfined and says so; a chat turn simply gets no file tools).
 * @param {{ fullAccess: boolean, mode: 'chat'|'workspace', supports: (flag: string) => boolean, readDirs?: string[], canRead?: boolean }} opts
 */
function claudeIsolation({ fullAccess, mode, supports, readDirs = [], canRead = false }) {
  if (fullAccess) {
    return {
      args: mode === 'workspace' ? ['--allowedTools', ACCOUNTANT_CLAUDE_TOOLS] : [],
      env: {},
      degraded: false,
    };
  }
  const restricted = supports('--restricted');
  const chatReads = mode === 'chat' && canRead && restricted;
  const tools = mode === 'workspace' ? ACCOUNTANT_CLAUDE_TOOLS : chatReads ? READ_ONLY_CLAUDE_TOOLS : '';
  const args = [
    ...(restricted ? ['--restricted'] : []),
    '--tools', tools,
    ...(mode === 'workspace' ? ['--allowedTools', ACCOUNTANT_CLAUDE_TOOLS] : []),
    ...(chatReads ? ['--allowedTools', READ_ONLY_CLAUDE_TOOLS] : []),
    ...(chatReads ? readDirs.filter((dir) => path.isAbsolute(dir)).flatMap((dir) => ['--add-dir', dir]) : []),
    ...(supports('--strict-mcp-config') ? ['--strict-mcp-config'] : []),
    ...(supports('--disable-slash-commands') ? ['--disable-slash-commands'] : []),
  ];
  return {
    args,
    env: { CLAUDE_CODE_DISABLE_AUTO_MEMORY: '1', CLAUDE_CODE_DISABLE_CLAUDE_MDS: '1' },
    // Without tools a chat turn cannot read anything, so only the accountant
    // runs unconfined on an old CLI; a chat turn loses its file reads instead.
    degraded: !restricted && (mode === 'workspace' || canRead),
  };
}

module.exports = {
  ACCOUNTANT_CLAUDE_TOOLS,
  codexIsolationArgs,
  claudeIsolation,
  claudeSupports,
  readCarriedCodexConfig,
  codexBinaryDirs,
};
