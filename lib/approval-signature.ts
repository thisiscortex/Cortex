import { normalizedCommandSignature } from './internal-browser-trust';

/**
 * Stable keys for remembered ("always allow this action") approvals.
 *
 * A remembered grant must survive the incidental differences between two
 * requests for the same action (flags, file arguments, shell wrapper, path
 * spelling) without widening to a different action. Simple commands are keyed
 * by program (plus subcommand for multi-command tools); anything compound,
 * destructive, network-capable, or interpreter-driven stays keyed by its exact
 * text, so a remembered grant can never authorize unseen code.
 */

const WINDOWS_PATH_RE = /^(?:[a-zA-Z]:(?:[\\/]|$)|[\\/]{2}[^\\/])/;
const EXECUTABLE_EXT_RE = /\.(?:exe|cmd|bat|com|ps1)$/i;
// Chaining, pipes, redirection, substitution, and variable expansion can hide
// a second action behind an approved first token.
const COMPOUND_RE = /[;&|`<>\r\n]|\$[({]|%[^%\s]+%/;
const ACTION_TOKEN_RE = /^[A-Za-z][\w:.-]*$/;

const POSIX_SHELLS = new Set(['sh', 'bash', 'zsh', 'dash', 'ksh', 'fish']);
const POWERSHELL = new Set(['powershell', 'pwsh']);

/** Tools whose first argument names the action (`git status`, `npm install`). */
const SUBCOMMAND_PROGRAMS = new Set([
  'brew', 'bun', 'bunx', 'cargo', 'choco', 'composer', 'docker', 'dotnet', 'gh', 'git', 'go',
  'gradle', 'kubectl', 'make', 'mvn', 'npm', 'npx', 'pip', 'pip3', 'pnpm', 'rustup', 'scoop',
  'uv', 'winget', 'yarn',
]);
/** Package-runner subcommands whose next argument is the script that actually runs. */
const SCRIPT_SUBCOMMANDS = new Set(['exec', 'run', 'run-script', 'x']);

/** Programs that are only ever remembered for their exact command text. */
const EXACT_ONLY_PROGRAMS = new Set([
  // Shells, interpreters, and wrappers run arbitrary code given as arguments.
  'awk', 'bash', 'builtin', 'cmd', 'command', 'csh', 'dash', 'deno', 'doas', 'env', 'eval', 'exec',
  'find', 'fish', 'gawk', 'invoke-expression', 'iex', 'ksh', 'nice', 'node', 'nohup', 'perl', 'php', 'powershell',
  'pwsh', 'py', 'python', 'python3', 'ruby', 'sh', 'source', 'start-process', 'saps', 'stdbuf',
  'sed', 'su', 'sudo', 'tcsh', 'time', 'timeout', 'watch', 'xargs', 'zsh',
  // Destructive or permission-changing operations.
  'chgrp', 'chmod', 'chown', 'dd', 'del', 'diskpart', 'erase', 'format', 'icacls', 'kill',
  'killall', 'mkfs', 'move', 'move-item', 'mv', 'pkill', 'rd', 'reboot', 'reg', 'remove-item',
  'ri', 'rm', 'rmdir', 'set-executionpolicy', 'shutdown', 'stop-process', 'takeown', 'taskkill',
  // Network transfer and remote execution.
  'curl', 'ftp', 'invoke-restmethod', 'invoke-webrequest', 'irm', 'iwr', 'nc', 'ncat', 'netcat',
  'rsync', 'scp', 'sftp', 'ssh', 'telnet', 'wget',
  // OS automation and persistence.
  'crontab', 'launchctl', 'open', 'osascript', 'schtasks', 'security', 'start', 'systemctl',
]);

export function isWindowsPath(value: string): boolean {
  return WINDOWS_PATH_RE.test(value.trim());
}

/**
 * Canonical spelling of a filesystem path for approval keys. Windows paths
 * are case-insensitive and accept either separator, so `c:/Repo/` and
 * `C:\repo` share one key. POSIX paths stay case-sensitive.
 */
export function normalizeApprovalPath(value: string): string {
  const trimmed = value.trim();
  if (!trimmed) return '';
  if (isWindowsPath(trimmed)) {
    const unc = /^[\\/]{2}/.test(trimmed);
    let out = trimmed.replace(/[\\/]+/g, '\\');
    if (unc) out = `\\${out}`;
    if (out.length > 3) out = out.replace(/\\+$/, '');
    return out.toLowerCase();
  }
  const out = trimmed.replace(/\/+/g, '/');
  return out.length > 1 ? out.replace(/\/+$/, '') : out;
}

/** Remembered-approval key for a shell command run in `cwd`. */
export function commandApprovalSignature(cwd: string | undefined, command: string | string[]): string {
  const scope = normalizeApprovalPath(cwd || '');
  const action = stableCommandAction(command, isWindowsPath(scope));
  if (action) return `cmd-action:${scope}:${action}`;
  const text = Array.isArray(command) ? command.join(' ') : command;
  return `command:${scope}:${normalizedCommandSignature(text)}`;
}

/**
 * The program-level action a command performs, or null when the command must
 * be remembered by its exact text.
 */
export function stableCommandAction(command: string | string[], windows = false): string | null {
  let tokens = Array.isArray(command) ? command.map(String) : tokenize(command);
  // Providers wrap commands in a login shell (`/bin/zsh -lc '…'`,
  // `powershell.exe -Command "…"`); the wrapped script is the real action.
  for (let depth = 0; tokens && depth < 2; depth += 1) {
    const inner = unwrapShell(tokens);
    if (inner === null) break;
    if (COMPOUND_RE.test(inner)) return null;
    tokens = tokenize(inner);
  }
  if (!tokens?.length) return null;
  if (tokens.some((token) => COMPOUND_RE.test(token))) return null;

  const program = programName(tokens[0], windows);
  const base = baseProgram(tokens[0]);
  if (!program || EXACT_ONLY_PROGRAMS.has(base)) return null;
  if (!SUBCOMMAND_PROGRAMS.has(base)) return program;

  const sub = tokens[1];
  if (!sub || !ACTION_TOKEN_RE.test(sub)) return null;
  if (!SCRIPT_SUBCOMMANDS.has(sub)) return `${program} ${sub}`;
  const script = tokens[2];
  return script && ACTION_TOKEN_RE.test(script) ? `${program} ${sub} ${script}` : null;
}

function programName(token: string, windows: boolean): string | null {
  // An assignment (`FOO=1 cmd`) or expansion changes what actually runs.
  if (!token || /[=$*?]/.test(token)) return null;
  // A path-qualified program (`./git`) is a different binary than `git` on
  // PATH, so it keeps its full normalized path.
  if (/[\\/]/.test(token)) {
    if (!isWindowsPath(token) && !token.startsWith('/')) return null;
    const normalized = normalizeApprovalPath(token);
    return isWindowsPath(normalized) ? normalized.replace(EXECUTABLE_EXT_RE, '') : normalized;
  }
  const bare = token.replace(EXECUTABLE_EXT_RE, '');
  return windows || bare !== token ? bare.toLowerCase() : bare;
}

function baseProgram(token: string): string {
  return (token.split(/[\\/]/).pop() || '').replace(EXECUTABLE_EXT_RE, '').toLowerCase();
}

/** The script a shell wrapper runs, or null when `tokens` is not a wrapper. */
function unwrapShell(tokens: string[]): string | null {
  const shell = baseProgram(tokens[0] || '');
  if (POSIX_SHELLS.has(shell)) {
    // `sh -c script` / `zsh -lc script`, with no positional arguments after.
    return tokens.length === 3 && /^-[a-z]*c[a-z]*$/.test(tokens[1]) ? tokens[2] : null;
  }
  if (POWERSHELL.has(shell)) {
    for (let i = 1; i < tokens.length; i += 1) {
      const flag = tokens[i].toLowerCase();
      if (flag === '-command' || flag === '-c') return tokens.length === i + 2 ? tokens[i + 1] : null;
      if (flag === '-executionpolicy') { i += 1; continue; }
      if (!['-noprofile', '-nologo', '-noninteractive'].includes(flag)) return null;
    }
    return null;
  }
  if (shell === 'cmd') {
    let i = 1;
    while (i < tokens.length && /^\/[ds]$/i.test(tokens[i])) i += 1;
    return /^\/c$/i.test(tokens[i] || '') && i + 1 < tokens.length ? tokens.slice(i + 1).join(' ') : null;
  }
  return null;
}

/**
 * POSIX-style word splitting: single quotes are literal; inside double quotes a
 * backslash only escapes `"`, `\`, `$` and backtick, so Windows paths such as
 * `"C:\Program Files\x.exe"` survive. Returns null for unbalanced quotes.
 */
function tokenize(command: string): string[] | null {
  const tokens: string[] = [];
  let current = '';
  let started = false;
  let quote: '"' | "'" | null = null;
  for (let i = 0; i < command.length; i += 1) {
    const ch = command[i];
    if (quote === "'") {
      if (ch === "'") quote = null; else current += ch;
      continue;
    }
    if (quote === '"') {
      if (ch === '"') quote = null;
      else if (ch === '\\' && i + 1 < command.length && '"\\$`'.includes(command[i + 1])) current += command[++i];
      else current += ch;
      continue;
    }
    if (/\s/.test(ch)) {
      if (started) tokens.push(current);
      current = '';
      started = false;
      continue;
    }
    started = true;
    if (ch === '"' || ch === "'") quote = ch;
    else current += ch;
  }
  if (quote) return null;
  if (started) tokens.push(current);
  return tokens;
}
