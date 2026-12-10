import { execFile } from 'child_process';
import { AGY_NO_AUTO_UPDATE_ENV, findAgyBin } from './paths';
import { isolatedProviderEnv } from './ai-trader-inference/process';

const AGY_MODELS_CACHE_MS = 5 * 60 * 1000;
const AGY_MODELS_ERROR_CACHE_MS = 15 * 1000;

export type AgyModelsResult = {
  ok: boolean;
  output: string;
  kind?: 'missing' | 'signed_out' | 'timeout' | 'error';
  durationMs: number;
  exitCode?: number | null;
};
let agyModelsCache: { at: number; result: AgyModelsResult } | null = null;
let agyModelsRequest: Promise<AgyModelsResult> | null = null;

// `agy models` lists the account's available models and exits non-zero (or errors
// about auth) when the CLI isn't signed in. It's the cheapest logged-in probe —
// analogous to `codex login status`.
export function inspectAgyModels(force = false): Promise<AgyModelsResult> {
  const cacheMs = agyModelsCache?.result.ok ? AGY_MODELS_CACHE_MS : AGY_MODELS_ERROR_CACHE_MS;
  if (!force && agyModelsCache && Date.now() - agyModelsCache.at < cacheMs) {
    return Promise.resolve(agyModelsCache.result);
  }
  if (agyModelsRequest) return agyModelsRequest;

  const request = new Promise<AgyModelsResult>((resolve) => {
    const started = Date.now();
    execFile(findAgyBin(), ['models'], {
      encoding: 'utf8',
      timeout: Number(process.env.AGY_MODELS_TIMEOUT_MS) || 45_000,
      env: isolatedProviderEnv(AGY_NO_AUTO_UPDATE_ENV),
    }, (error, stdout, stderr) => {
      const output = `${stdout || ''}${stderr || ''}${error?.message || ''}`;
      const kind = !error ? undefined
        : isAntigravityCliMissing(output) ? 'missing' as const
          : error.killed || error.code === 'ETIMEDOUT' || /timed?\s*out/i.test(output) ? 'timeout' as const
            : isAntigravityCliLoggedOut(output) ? 'signed_out' as const
              : 'error' as const;
      const result: AgyModelsResult = {
        ok: !error,
        output: error ? output : stdout || '',
        kind,
        durationMs: Date.now() - started,
        exitCode: typeof error?.code === 'number' ? error.code : null,
      };
      agyModelsCache = { at: Date.now(), result };
      resolve(result);
    });
  }).finally(() => {
    if (agyModelsRequest === request) agyModelsRequest = null;
  });
  agyModelsRequest = request;
  return request;
}

export const ANTIGRAVITY_CLI_LOGIN_REQUIRED_CODE = 'ANTIGRAVITY_CLI_LOGIN_REQUIRED';
export const ANTIGRAVITY_CLI_LOGIN_REQUIRED_MESSAGE =
  'Antigravity CLI (agy) is not signed in. Run `agy` once and complete Google sign-in, then try again.';

export function antigravityCliLoginRequiredPayload(message = ANTIGRAVITY_CLI_LOGIN_REQUIRED_MESSAGE) {
  return {
    error: message,
    code: ANTIGRAVITY_CLI_LOGIN_REQUIRED_CODE,
    loginCommand: 'agy',
  };
}

export function isAntigravityCliMissing(output: string): boolean {
  return /ENOENT|command not found|no such file|not found/i.test(output);
}

export function isAntigravityCliLoggedOut(output: string): boolean {
  return /not (?:signed in|logged in|authenticated)|please (?:sign in|log in)|authentication required|unauthenticated|login required|\b401\b|\b403\b/i.test(
    output,
  );
}

export function isAntigravityCliLoginRequiredError(value: unknown): boolean {
  const text =
    typeof value === 'string'
      ? value
      : value instanceof Error
        ? value.message
        : JSON.stringify(value || '');
  return (
    isAntigravityCliLoggedOut(text) ||
    (/launch the CLI without arguments to sign in|complete Google sign-in|agy/i.test(text)
      && /sign in|login required|not signed in/i.test(text))
  );
}

/**
 * `agy models` is useful for setup UI, but it talks to a separate catalog
 * endpoint and is not proof that an authenticated `agy -p` turn cannot run.
 * Keep it advisory for turn startup: only a missing executable or an explicit
 * signed-out response may block the real turn. This avoids rejecting a healthy
 * CLI after a transient/slow model-catalog request.
 */
export function assertAgyReady(result: AgyModelsResult): void {
  if (result.ok) return;
  if (isAntigravityCliMissing(result.output)) {
    throw Object.assign(
      new Error('Antigravity CLI (agy) is not installed. Install it from https://antigravity.google/product/antigravity-cli'),
      { status: 500, code: 'ANTIGRAVITY_CLI_NOT_INSTALLED' },
    );
  }
  if (result.kind === 'signed_out' || isAntigravityCliLoggedOut(result.output)) {
    throw Object.assign(new Error(ANTIGRAVITY_CLI_LOGIN_REQUIRED_MESSAGE), {
      status: 401,
      code: ANTIGRAVITY_CLI_LOGIN_REQUIRED_CODE,
    });
  }
}

/** Returns a list of available model display names, or [] when unavailable. */
export async function listAgyModels(force = false): Promise<string[]> {
  const { ok, output } = await inspectAgyModels(force);
  if (!ok) return [];
  return parseAgyModelsOutput(output);
}

export function parseAgyModelsOutput(output: string): string[] {
  return output
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line && !/^usage:/i.test(line))
    .map((line) => {
      const columns = line.split('\t').map((column) => column.trim()).filter(Boolean);
      // Current agy emits `<stable id>\t<display name>`, while older builds
      // emitted only the display name. `--model` accepts the display name shown
      // in its own "Available models" error list, not the entire tabbed row.
      return columns.at(-1) || '';
    })
    .filter(Boolean);
}

export async function agyAuthStatus(force = false): Promise<{ loggedIn: boolean; installed: boolean; error?: string }> {
  const { ok, output, kind } = await inspectAgyModels(force);
  if (ok && output.trim()) return { loggedIn: true, installed: true };
  if (isAntigravityCliMissing(output)) {
    return { loggedIn: false, installed: false, error: 'Antigravity CLI (agy) is not installed.' };
  }
  if (kind === 'timeout') return { loggedIn: false, installed: true, error: 'Antigravity CLI model discovery timed out. Retry instead of signing in again.' };
  if (kind === 'error') return { loggedIn: false, installed: true, error: 'Could not inspect Antigravity CLI readiness.' };
  return { loggedIn: false, installed: true, error: ANTIGRAVITY_CLI_LOGIN_REQUIRED_MESSAGE };
}

/**
 * Starts model discovery without placing it on the turn's critical path.
 * A first `agy models` call can stall independently of an authenticated agent
 * process, particularly in a GUI-launched environment. Reuse a completed
 * probe when one exists (so known missing/signed-out states still fail fast),
 * otherwise let the actual `agy -p` invocation be authoritative.
 */
export function ensureAgyReady(): void {
  if (agyModelsCache) assertAgyReady(agyModelsCache.result);
  void inspectAgyModels().catch(() => {
    // inspectAgyModels resolves its own failures; keep this defensive so an
    // advisory background probe can never create an unhandled rejection.
  });
}
