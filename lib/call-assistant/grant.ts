/**
 * Feature grant for the installed Call Assistant product.
 *
 * The Local Concierge feature flags are resolved from the environment
 * (`lib/local-concierge/feature-flags.ts`). Installing the Store product grants
 * the same gate set the macOS development launcher exports, minus the two in
 * `neverGranted` — see `granted-flags.json` for the list and why each is there.
 *
 * Two appliers exist on purpose, because two processes read these values:
 *   - This module runs inside the Next server, so an install takes effect for
 *     the MCP and retained internal renderer bridge without restarting Cortex.
 *   - `electron/call-assistant-grant.js` runs at Electron main startup, which is
 *     where the native concierge host, the BlackHole usage guard, and the audio
 *     adapters are constructed — and which propagates `process.env` into the
 *     bundled Next server child. Physical dialing therefore needs one Cortex
 *     restart after install; the installer says so in its log.
 *
 * Both read the same JSON so the two can never drift.
 */

import { loadSettings } from '../settings';
import { CALL_ASSISTANT_PRODUCT_ID } from '../appstore';
import grantedFlags from './granted-flags.json';
import { windowsCallAudioSetupRecorded } from './windows-reboot';
import { usableBlackHoleUsageGuardPath } from './install-state';

export {
  CALL_ASSISTANT_RUN_DIR,
  CALL_ASSISTANT_STATE_FILE,
  readCallAssistantRunState,
  usableBlackHoleUsageGuardPath,
  writeCallAssistantRunState,
  type CallAssistantRunState,
} from './install-state';

export const CALL_ASSISTANT_GRANTED_FLAGS: Readonly<Record<string, string>> = Object.freeze({
  ...grantedFlags.flags,
});
export const CALL_ASSISTANT_WINDOWS_GRANTED_FLAGS: Readonly<Record<string, string>> = Object.freeze({
  ...(grantedFlags.platformFlags?.win32 || {}),
});
export const CALL_ASSISTANT_GRANTED_FLAG_KEYS = Object.freeze(Object.keys(CALL_ASSISTANT_GRANTED_FLAGS));
export const CALL_ASSISTANT_NEVER_GRANTED_FLAG_KEYS = Object.freeze([...grantedFlags.neverGranted]);
export const CALL_ASSISTANT_GUARD_PATH_KEY = grantedFlags.guardPathKey;

function grantedFlagsForPlatform(platform: NodeJS.Platform, env: NodeJS.ProcessEnv): Readonly<Record<string, string>> {
  if (platform === 'darwin') return CALL_ASSISTANT_GRANTED_FLAGS;
  // Windows Phone Link/VoiceMeeter remains a development-only path. A
  // packaged Windows install may provision the host drivers, but it must not
  // arm this unproven physical call route.
  if (platform === 'win32' && env.NODE_ENV !== 'production') return CALL_ASSISTANT_WINDOWS_GRANTED_FLAGS;
  return Object.freeze({});
}

/**
 * Product-owned install evidence. A settings flag alone must never arm calling:
 * macOS needs the executable guard produced at the end of setup, while Windows
 * needs its owner-only setup receipt (or the bounded legacy success record).
 */
export function callAssistantInstallEvidence(platform: NodeJS.Platform = process.platform): boolean {
  if (platform === 'darwin') return usableBlackHoleUsageGuardPath() !== null;
  if (platform === 'win32') return windowsCallAudioSetupRecorded();
  return false;
}

/** Keys this process granted, so a revoke never clears a launcher-set value. */
const grantedByInstall = new Set<string>();

let cachedInstalled: boolean | null = null;
let cachedAt = 0;
const CACHE_TTL_MS = 5_000;

export function callAssistantInstalled(): boolean {
  const now = Date.now();
  if (cachedInstalled !== null && now - cachedAt < CACHE_TTL_MS) return cachedInstalled;
  let installed = false;
  try {
    installed = loadSettings().installedProducts[CALL_ASSISTANT_PRODUCT_ID] === true
      && callAssistantInstallEvidence();
  } catch {
    installed = false;
  }
  cachedInstalled = installed;
  cachedAt = now;
  return installed;
}

/** Drop the memoized installed flag after the installer mutates settings. */
export function resetCallAssistantGrantCache(): void {
  cachedInstalled = null;
  cachedAt = 0;
}

/**
 * Apply or revoke the grant on `env` to match the installed flag. Idempotent and
 * cheap enough for a per-request call; the installed flag is memoized briefly.
 * An operator-provided value always wins — this only fills unset keys.
 */
export function applyCallAssistantGrant(env: NodeJS.ProcessEnv = process.env): void {
  if (!callAssistantInstalled()) {
    for (const key of grantedByInstall) delete env[key];
    grantedByInstall.clear();
    return;
  }
  const platformFlags = grantedFlagsForPlatform(process.platform, env);
  if (Object.keys(platformFlags).length === 0) {
    for (const key of grantedByInstall) delete env[key];
    grantedByInstall.clear();
    return;
  }
  const guardPath = usableBlackHoleUsageGuardPath();
  const values: Record<string, string> = {
    ...platformFlags,
    ...(process.platform === 'darwin' && guardPath ? { [CALL_ASSISTANT_GUARD_PATH_KEY]: guardPath } : {}),
  };
  for (const [key, value] of Object.entries(values)) {
    if (typeof env[key] === 'string' && env[key] !== '') continue;
    env[key] = value;
    grantedByInstall.add(key);
  }
}

/**
 * Call before reading Local Concierge feature flags on a request path, so an
 * install (or uninstall) takes effect without restarting Cortex.
 */
export function ensureCallAssistantGrantApplied(): void {
  applyCallAssistantGrant(process.env);
}
