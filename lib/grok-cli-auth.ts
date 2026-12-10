import { execFile } from 'child_process';
import { findGrokBin } from './paths';
import { isolatedProviderEnv } from './ai-trader-inference/process';

const GROK_MODELS_CACHE_MS = 5 * 60 * 1000;
const GROK_MODELS_ERROR_CACHE_MS = 15 * 1000;
const ANSI_RE = /\x1b\[[0-?]*[ -/]*[@-~]/g;

export type GrokModelsResult = {
  ok: boolean;
  output: string;
  kind?: 'missing' | 'signed_out' | 'timeout' | 'error';
  durationMs: number;
};
let grokModelsCache: { at: number; result: GrokModelsResult } | null = null;
let grokModelsRequest: Promise<GrokModelsResult> | null = null;

export interface GrokCliLaunchOptions {
  /** Internal verifier hook. Production callers leave this empty. */
  binPath?: string;
  /** Internal verifier argv inserted before Grok's production argv. */
  binArgsPrefix?: readonly string[];
}

export const GROK_CLI_LOGIN_REQUIRED_CODE = 'GROK_CLI_LOGIN_REQUIRED';
export const GROK_CLI_NOT_INSTALLED_CODE = 'GROK_CLI_NOT_INSTALLED';
export const GROK_CLI_LOGIN_REQUIRED_MESSAGE =
  'Grok Build is not signed in. Sign in with your Grok account, then try again.';

export function grokCliLoginRequiredPayload(message = GROK_CLI_LOGIN_REQUIRED_MESSAGE) {
  return {
    error: message,
    code: GROK_CLI_LOGIN_REQUIRED_CODE,
    loginCommand: 'grok login',
  };
}

export function isGrokCliMissing(output: string): boolean {
  return /ENOENT|command not found|no such file|not found/i.test(output);
}

export function isGrokCliLoggedOut(output: string): boolean {
  return /you are not authenticated|not signed in|no auth credentials|run [`']?grok login|authentication required|unauthenticated|login required|token expired|\b401\b|\b403\b/i.test(
    output,
  );
}

export function isGrokCliLoginRequiredError(value: unknown): boolean {
  const text =
    typeof value === 'string'
      ? value
      : value instanceof Error
        ? `${value.message} ${(value as Error & { cause?: unknown }).cause || ''}`
        : JSON.stringify(value || '');
  return isGrokCliLoggedOut(text) || (
    /grok/i.test(text) && /sign in|log in|login|authenticate/i.test(text)
  );
}

export function inspectGrokModels(force = false, options: GrokCliLaunchOptions = {}): Promise<GrokModelsResult> {
  const customLaunch = !!options.binPath || !!options.binArgsPrefix?.length;
  const cacheMs = grokModelsCache?.result.ok ? GROK_MODELS_CACHE_MS : GROK_MODELS_ERROR_CACHE_MS;
  if (!customLaunch && !force && grokModelsCache && Date.now() - grokModelsCache.at < cacheMs) {
    return Promise.resolve(grokModelsCache.result);
  }
  if (!customLaunch && grokModelsRequest) return grokModelsRequest;

  const request = new Promise<GrokModelsResult>((resolve) => {
    const started = Date.now();
    execFile(options.binPath || findGrokBin(), [...(options.binArgsPrefix || []), 'models'], {
      encoding: 'utf8',
      timeout: 20_000,
      env: isolatedProviderEnv({ GROK_DISABLE_AUTOUPDATER: '1' }),
    }, (error, stdout, stderr) => {
      const output = `${stdout || ''}\n${stderr || ''}\n${error?.message || ''}`.replace(ANSI_RE, '');
      const result = {
        ok: !error && !isGrokCliLoggedOut(output),
        output,
        kind: !error ? undefined
          : isGrokCliMissing(output) ? 'missing' as const
            : error.killed || error.code === 'ETIMEDOUT' || /timed?\s*out/i.test(output) ? 'timeout' as const
              : isGrokCliLoggedOut(output) ? 'signed_out' as const
                : 'error' as const,
        durationMs: Date.now() - started,
      };
      if (!customLaunch) grokModelsCache = { at: Date.now(), result };
      resolve(result);
    });
  }).finally(() => {
    if (!customLaunch && grokModelsRequest === request) grokModelsRequest = null;
  });
  if (!customLaunch) grokModelsRequest = request;
  return request;
}

/** Returns model IDs reported by `grok models`, or [] when unavailable. */
export async function listGrokCliModels(force = false): Promise<string[]> {
  const { ok, output } = await inspectGrokModels(force);
  if (!ok) return [];

  const lines = output.split(/\r?\n/).map((line) => line.trim());
  const marker = lines.findIndex((line) => /^available models:?$/i.test(line));
  const candidates = (marker >= 0 ? lines.slice(marker + 1) : lines)
    .filter((line) => line
      && !/^default model:/i.test(line)
      && !/^available models:?$/i.test(line)
      && !/^\d{4}-\d{2}-\d{2}T/.test(line)
      && !/\b(?:WARN|ERROR)\b/.test(line));
  const models = candidates.map((line) => {
    const clean = line
      .replace(/^[*•>-]+\s*/, '')
      .replace(/\s*\((?:default|active)\)\s*$/i, '')
      .trim();
    return clean.split(/\s{2,}|\s+-\s+/)[0]?.trim() || '';
  }).filter(Boolean);

  const defaultModel = lines
    .map((line) => line.match(/^default model:\s*(.+)$/i)?.[1]?.trim())
    .find((value): value is string => !!value);
  return Array.from(new Set([...(defaultModel ? [defaultModel] : []), ...models]));
}

export async function grokAuthStatus(force = false): Promise<{ loggedIn: boolean; installed: boolean; error?: string }> {
  const { ok, output, kind } = await inspectGrokModels(force);
  if (ok) return { loggedIn: true, installed: true };
  if (isGrokCliMissing(output)) {
    return { loggedIn: false, installed: false, error: 'Grok Build CLI is not installed.' };
  }
  if (isGrokCliLoggedOut(output)) {
    return { loggedIn: false, installed: true, error: GROK_CLI_LOGIN_REQUIRED_MESSAGE };
  }
  if (kind === 'timeout') return { loggedIn: false, installed: true, error: 'Grok model discovery timed out. Retry instead of signing in again.' };
  return { loggedIn: false, installed: true, error: output.trim() || 'Could not check Grok Build sign-in status.' };
}

export async function ensureGrokReady(options: GrokCliLaunchOptions = {}): Promise<void> {
  const { ok, output, kind } = await inspectGrokModels(false, options);
  if (ok) return;
  if (isGrokCliMissing(output)) {
    throw Object.assign(
      new Error('Grok Build CLI is not installed. Install it from https://x.ai/cli.'),
      { status: 500, code: GROK_CLI_NOT_INSTALLED_CODE },
    );
  }
  if (isGrokCliLoggedOut(output)) {
    throw Object.assign(new Error(GROK_CLI_LOGIN_REQUIRED_MESSAGE), {
      status: 401,
      code: GROK_CLI_LOGIN_REQUIRED_CODE,
    });
  }
  if (kind === 'timeout') throw Object.assign(new Error('Grok readiness check timed out.'), { status: 504, code: 'GROK_CLI_TIMEOUT' });
  throw Object.assign(new Error(output.trim() || 'Grok Build is not ready.'), { status: 502 });
}
