import { execFileSync } from 'child_process';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { scrubLocalConciergeProviderEnvironment } from './local-concierge/mcp';
import { scrubMetaApiSecrets } from './meta-model-api/config';
import { findGeminiBin, findNodeBin } from './paths';

// Gemini is a My MCPs registration target, not a Cortex EngineKind.
export function geminiUserSettingsPath(): string {
  return path.join(process.env.GEMINI_CLI_HOME || os.homedir(), '.gemini', 'settings.json');
}

export function geminiUserServerNames(): Set<string> {
  const raw = readGeminiSettings();
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)
    || (raw.mcpServers !== undefined && (!raw.mcpServers || typeof raw.mcpServers !== 'object' || Array.isArray(raw.mcpServers)))) {
    throw new Error('Invalid Gemini MCP settings');
  }
  return new Set(Object.keys(raw.mcpServers ?? {}));
}

function readGeminiSettings(): any {
  const text = fs.readFileSync(geminiUserSettingsPath(), 'utf8');
  try {
    return JSON.parse(text);
  } catch {
    // JSON.parse errors can quote config text containing credentials.
    throw new Error('Invalid Gemini MCP settings JSON');
  }
}

function runGemini(args: string[], secrets: string[] = []): void {
  let bin = findGeminiBin();
  // Node cannot execFile an npm .cmd shim on Windows. Invoke the package's
  // JS entry through Node, retaining argv boundaries without a shell.
  if (process.platform === 'win32' && /\.cmd$/i.test(bin)) {
    const entry = path.join(path.dirname(bin), 'node_modules', '@google', 'gemini-cli', 'dist', 'index.js');
    if (!fs.existsSync(entry)) throw new Error('Gemini CLI npm entry not found. Set GEMINI_BIN to a native launcher.');
    args = [entry, ...args];
    bin = findNodeBin();
  }
  try {
    execFileSync(bin, args, {
      encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], timeout: 30_000,
      env: scrubLocalConciergeProviderEnvironment(scrubMetaApiSecrets<NodeJS.ProcessEnv>({ ...process.env })),
    });
  } catch (error) {
    // Node's error.message embeds argv, which can contain env secrets.
    const failure = error as NodeJS.ErrnoException & { stderr?: string | Buffer };
    if (failure.code === 'ENOENT') throw new Error('Gemini CLI is not installed or could not be found. Install @google/gemini-cli or set GEMINI_BIN.');
    let message = String(failure.stderr ?? '').replace(/\x1b\[[0-9;]*m/g, '').trim();
    for (const secret of secrets) if (secret) message = message.split(secret).join('[redacted]');
    throw new Error(message || 'Gemini MCP command failed');
  }
}

export function addGeminiUserMcp(name: string, command: string, args: string[], env: Record<string, string>): void {
  // Gemini CLI 0.62 splits KEY=VALUE on every '=' and truncates the value.
  // Fail before writing rather than registering a server with a broken secret.
  if (Object.values(env).some((value) => value.includes('='))) {
    throw new Error('Gemini CLI cannot safely save env values containing "=" via --env. Configure this server in Gemini settings manually.');
  }
  // The separator preserves flags belonging to the MCP server itself.
  const flags = ['mcp', 'add', '--scope', 'user', '--transport', 'stdio'];
  for (const [key, value] of Object.entries(env)) flags.push('--env', `${key}=${value}`);
  runGemini([...flags, name, command, '--', ...args], Object.values(env));
  const saved = readGeminiSettings()?.mcpServers?.[name];
  if (!saved || saved.command !== command || JSON.stringify(saved.args ?? []) !== JSON.stringify(args)
    || Object.entries(env).some(([key, value]) => saved.env?.[key] !== value)) {
    throw new Error(`Gemini did not save ${name} with the requested command, args and env`);
  }
}

export function removeGeminiUserMcp(name: string): void {
  runGemini(['mcp', 'remove', '--scope', 'user', name]);
  if (geminiUserServerNames().has(name)) throw new Error(`Gemini did not remove ${name} from its config`);
}
