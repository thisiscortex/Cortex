#!/usr/bin/env node
/**
 * OpenMontage MCP server (stdio).
 *
 * Gives any Cortex session — regardless of its own working directory or CLI
 * provider — access to the installed OpenMontage checkout (an agentic
 * video-production toolkit that's driven by reading its own skill files and
 * running its own scripts, not by a simple function call). Two tools:
 *   - read_file: read a file inside the checkout (AGENT_GUIDE.md, referenced
 *     skills, project state, ...).
 *   - exec: run a shell command inside the checkout (git, python, node, make,
 *     the hyperframes CLI, ffmpeg, ...) — the same shell access the session's
 *     own CLI already has, just reachable without cd'ing there first.
 *
 * Environment:
 *   OPENMONTAGE_DIR             absolute path to the OpenMontage checkout (required)
 *   OPENMONTAGE_MCP_TIMEOUT_MS  default per-call exec timeout in ms (default 120000)
 */
import '../action-log/tap.mjs';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { spawn } from 'child_process';
import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { CallToolRequestSchema, ListToolsRequestSchema } from '@modelcontextprotocol/sdk/types.js';

if (!process.env.OPENMONTAGE_DIR) {
  console.error('OPENMONTAGE_DIR is not set');
  process.exit(1);
}
// Normalize so a trailing slash (or relative path) in the env var can't break
// the containment checks below, which compare against ROOT + path.sep.
const ROOT = path.resolve(process.env.OPENMONTAGE_DIR);
const IS_WINDOWS = process.platform === 'win32';
const DEFAULT_TIMEOUT_MS = Number(process.env.OPENMONTAGE_MCP_TIMEOUT_MS || 120_000);
const MAX_TIMEOUT_MS = 600_000;
const MAX_OUTPUT_CHARS = 20_000;
// Live cap on accumulated exec output: keep a margin over what we report so
// the final truncation note is accurate, but never buffer unbounded output
// from a chatty command (e.g. a verbose render loop) in memory.
const MAX_BUFFER_CHARS = 400_000;
const MAX_READ_BYTES = 200_000;

// Bounds the *starting* directory of read_file/exec to the checkout. `exec`
// still runs a real shell, so a command can `cd` elsewhere afterward — this
// mirrors the same system access the session's own CLI (Claude Code/Codex)
// already has when driving a local session, not a new capability.
function resolveInRoot(relPath) {
  const resolved = path.resolve(ROOT, relPath || '.');
  if (resolved !== ROOT && !resolved.startsWith(ROOT + path.sep)) {
    throw new Error(`Path escapes the OpenMontage checkout: ${relPath}`);
  }
  return resolved;
}

function truncate(text) {
  if (text.length <= MAX_OUTPUT_CHARS) return text;
  return `${text.slice(0, MAX_OUTPUT_CHARS)}\n… truncated (${text.length - MAX_OUTPUT_CHARS} more chars)`;
}

const TOOLS = [
  {
    name: 'read_file',
    description:
      'Read a text file inside the OpenMontage checkout by path relative to its root (e.g. "AGENT_GUIDE.md", "skills/meta/onboarding.md"). Always read AGENT_GUIDE.md first before doing any video-production work.',
    inputSchema: {
      type: 'object',
      properties: {
        path: { type: 'string', description: 'Path relative to the OpenMontage checkout root.' },
      },
      required: ['path'],
    },
  },
  {
    name: 'exec',
    description:
      "Run a shell command inside the OpenMontage checkout (git, python, node, make, the hyperframes CLI, ffmpeg, etc). Runs with the same system access the session's own shell has; `cwd` is relative to the checkout root and defaults to it.",
    inputSchema: {
      type: 'object',
      properties: {
        command: { type: 'string', description: 'Shell command to run.' },
        cwd: { type: 'string', description: 'Optional subdirectory (relative to the checkout root) to run in.' },
        timeoutMs: {
          type: 'number',
          description: `Timeout in ms (default ${DEFAULT_TIMEOUT_MS}, max ${MAX_TIMEOUT_MS}).`,
        },
      },
      required: ['command'],
    },
  },
];

function handleReadFile(args) {
  const target = resolveInRoot(String(args?.path || ''));
  let stat;
  try {
    stat = fs.statSync(target);
  } catch {
    throw new Error(`File not found: ${args.path}`);
  }
  if (!stat.isFile()) throw new Error(`Not a file: ${args.path}`);
  if (stat.size > MAX_READ_BYTES) {
    throw new Error(`File too large to read inline (${stat.size} bytes) — use exec (e.g. head/sed/ffprobe) instead.`);
  }
  const text = fs.readFileSync(target, 'utf8');
  return { content: [{ type: 'text', text }] };
}

// The checkout's venv keeps its executables under bin/ on POSIX, Scripts/ on
// Windows. Returns null when no venv has been provisioned yet (fresh clone
// before `make setup` completed).
function venvBinDir() {
  const candidates = [path.join(ROOT, '.venv', 'bin'), path.join(ROOT, '.venv', 'Scripts')];
  return candidates.find((p) => fs.existsSync(p)) || null;
}

// This server can be reached through a chain (GUI app -> CLI -> this process)
// that inherits launchd's minimal PATH (/usr/bin:/bin:/usr/sbin:/sbin), so a
// bare `python3` can silently resolve to Apple's stub interpreter instead of
// the checkout's own fully-provisioned .venv. Put the venv first on PATH (the
// same effect `source .venv/bin/activate` has) so unqualified python/pip calls
// hit the right interpreter regardless of the parent chain's PATH. Common
// install locations are added as a fallback for non-python tools (git, node,
// ffmpeg, the hyperframes CLI) in case the inherited PATH is minimal too.
function execEnv() {
  const venvBin = venvBinDir();
  const home = os.homedir();
  const posixFallbacks = IS_WINDOWS
    ? []
    : [
        path.join(home, '.local', 'bin'),
        path.join(home, '.bun', 'bin'),
        '/opt/homebrew/bin',
        '/opt/homebrew/sbin',
        '/usr/local/bin',
      ];
  const extraPaths = [venvBin, ...posixFallbacks].filter((p) => p && fs.existsSync(p));
  const existingPath = process.env.PATH || (IS_WINDOWS ? '' : '/usr/bin:/bin:/usr/sbin:/sbin');
  return {
    ...process.env,
    PATH: [...extraPaths, existingPath].filter(Boolean).join(path.delimiter),
    ...(venvBin ? { VIRTUAL_ENV: path.dirname(venvBin) } : {}),
  };
}

// Platform shell for exec. On POSIX, bash with a NON-login -c: macOS's
// login-shell profile chain runs path_helper, which reorders PATH from
// /etc/paths(.d) and would demote the venv execEnv() just put first. On
// Windows there is no bash guarantee — use the command interpreter.
function shellSpawnArgs(command) {
  if (IS_WINDOWS) {
    const comspec = process.env.COMSPEC || 'cmd.exe';
    return { bin: comspec, args: ['/d', '/s', '/c', command] };
  }
  return { bin: 'bash', args: ['-c', command] };
}

function handleExec(args) {
  const command = String(args?.command || '').trim();
  if (!command) throw new Error('command is required');
  const cwd = resolveInRoot(String(args?.cwd || '.'));
  if (!fs.existsSync(cwd)) throw new Error(`Directory does not exist in the checkout: ${args?.cwd || '.'}`);
  const timeoutMs = Math.min(Math.max(Number(args?.timeoutMs) || DEFAULT_TIMEOUT_MS, 1000), MAX_TIMEOUT_MS);

  return new Promise((resolve) => {
    const { bin, args: shellArgs } = shellSpawnArgs(command);
    // Detached on POSIX so the shell gets its own process group and a timeout
    // can kill the whole tree — SIGTERM to just the shell would orphan
    // long-running grandchildren (a render, an ffmpeg encode) mid-flight.
    const child = spawn(bin, shellArgs, {
      cwd,
      env: execEnv(),
      detached: !IS_WINDOWS,
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'pipe'],
    });

    let stdout = '';
    let stderr = '';
    let timedOut = false;
    let settled = false;

    const killTree = () => {
      try {
        if (!IS_WINDOWS && child.pid) process.kill(-child.pid, 'SIGKILL');
        else child.kill('SIGKILL');
      } catch { /* already gone */ }
    };
    const timer = setTimeout(() => {
      timedOut = true;
      killTree();
    }, timeoutMs);

    const capture = (current, chunk) =>
      current.length >= MAX_BUFFER_CHARS ? current : current + chunk.toString();
    child.stdout.on('data', (d) => { stdout = capture(stdout, d); });
    child.stderr.on('data', (d) => { stderr = capture(stderr, d); });

    const finish = (code) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      const text = [
        `exit code: ${timedOut ? `timed out after ${timeoutMs}ms (process tree killed)` : code}`,
        '',
        'STDOUT:',
        truncate(stdout) || '(empty)',
        '',
        'STDERR:',
        truncate(stderr) || '(empty)',
      ].join('\n');
      resolve({ content: [{ type: 'text', text }], isError: timedOut || code !== 0 });
    };

    child.on('close', (code) => finish(code));
    // `close` waits for the stdio pipes to drain — a backgrounded grandchild
    // that inherited our pipes (e.g. `some-server &` without a redirect) would
    // keep them open indefinitely even though the shell already exited. Settle
    // shortly after `exit` in that case; the stray output is forfeited, which
    // the instructions warn about (background with output redirected to a log).
    child.on('exit', (code) => { setTimeout(() => finish(code), 1000); });
    child.on('error', (err) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve({ content: [{ type: 'text', text: `Error: ${err.message}` }], isError: true });
    });
  });
}

const server = new Server(
  { name: 'openmontage', version: '1.0.0' },
  {
    capabilities: { tools: {} },
    instructions: [
      `These tools operate on the installed OpenMontage checkout at ${ROOT}, an agentic video-production toolkit.`,
      'Before doing any video-production work (making, editing, or rendering a video), call read_file with path "AGENT_GUIDE.md" first and follow it as the operating contract — it routes to the right skill files for the request.',
      'Use exec to run scripts and CLI commands (git, python, node, make, the hyperframes CLI, ffmpeg) inside the checkout to carry out the work the guide describes.',
      "exec runs with the checkout's own .venv already first on PATH when one exists, so plain `python`/`python3`/`pip` already target it — no need to spell out .venv/bin/python.",
      'For commands that outlive a timeout window (long renders, servers), start them backgrounded with output redirected to a log file, then poll the log with follow-up exec calls.',
    ].join(' '),
  },
);

server.setRequestHandler(ListToolsRequestSchema, async () => ({ tools: TOOLS }));

server.setRequestHandler(CallToolRequestSchema, async (req) => {
  const { name, arguments: args = {} } = req.params;
  try {
    if (name === 'read_file') return handleReadFile(args);
    if (name === 'exec') return await handleExec(args);
    throw new Error(`Unknown tool: ${name}`);
  } catch (e) {
    return { content: [{ type: 'text', text: `Error: ${e.message}` }], isError: true };
  }
});

await server.connect(new StdioServerTransport());
