import fs from 'node:fs';
import path from 'node:path';
import type { SiteBridgeSurface } from '../manifest';
import { appPaths } from '../paths';
import { callBrowser } from './browser';
import { HostCallError, type HostHandlers } from './capabilities';

/**
 * App API 1.11 `browser.siteBridge`.
 *
 * The app names an operation; Cortex supplies everything that decides what
 * runs and where: the origin and the script both come from the installed,
 * signature-verified manifest and package, read fresh from `current/` on every
 * call. The app can pass only an operation name and a JSON argument object.
 */

const ACTION = 'app-site-bridge';
const MAX_SCRIPT_BYTES = 512 * 1024;
const OP = /^[a-z][a-z0-9-]{0,39}$/;
// Allow the page script's own answer time plus the bridge round trip.
const TRANSPORT_SLACK_MS = 15_000;

function fail(message: string, code = 'invalid_site_bridge_request', status = 400): never {
  throw new HostCallError(message, code, status);
}

/** Read the declared script from the install, refusing anything that is not a
 * regular file inside `current/` (symlink escapes included). */
export function readSiteBridgeScript(appId: string, surface: SiteBridgeSurface): string {
  const current = appPaths(appId).current;
  let root: string;
  let file: string;
  try {
    root = fs.realpathSync(current);
    file = fs.realpathSync(path.resolve(current, surface.script));
  } catch {
    return fail('The site bridge script is not installed.', 'site_bridge_script_missing', 500);
  }
  if (file !== root && !file.startsWith(root + path.sep)) {
    return fail('The site bridge script is outside the installed package.', 'site_bridge_script_missing', 500);
  }
  const stat = fs.statSync(file);
  if (!stat.isFile() || stat.size === 0 || stat.size > MAX_SCRIPT_BYTES) {
    return fail('The site bridge script is not a usable file.', 'site_bridge_script_missing', 500);
  }
  return fs.readFileSync(file, 'utf8');
}

export function appSiteBridgeHandlers(appId: string, surface: SiteBridgeSurface | null): HostHandlers {
  return {
    async 'browser.siteBridge'(params, context) {
      // The permission is checked by the bridge gate; a manifest that holds it
      // is also required (by the validator) to declare the surface.
      if (!surface) return fail('This app declares no site bridge.', 'site_bridge_undeclared', 403);
      const allowed = ['operation', 'op', 'args', 'path', 'timeoutMs'];
      if (Object.keys(params).some((key) => !allowed.includes(key))) fail('Unexpected site bridge fields.');
      const operation = params.operation;
      const base = { action: ACTION, appId: context.appId, origin: surface.origin };
      if (operation === 'status') return callBrowser({ ...base, operation }, context.signal);
      if (operation === 'open') {
        if (params.path !== undefined && typeof params.path !== 'string') fail('path must be a string.');
        return callBrowser({ ...base, operation, path: params.path ?? '/' }, context.signal);
      }
      if (operation !== 'run') fail('operation must be status, open, or run.');
      if (typeof params.op !== 'string' || !OP.test(params.op)) fail('op is invalid.');
      const args = params.args ?? {};
      if (!args || typeof args !== 'object' || Array.isArray(args)) fail('args must be an object.');
      const timeoutMs = params.timeoutMs === undefined ? 30_000 : Number(params.timeoutMs);
      if (!Number.isInteger(timeoutMs) || timeoutMs < 1_000 || timeoutMs > 240_000) fail('timeoutMs must be 1000-240000.');
      const script = readSiteBridgeScript(appId, surface);
      const signal = AbortSignal.any([
        ...(context.signal ? [context.signal] : []),
        AbortSignal.timeout(timeoutMs + TRANSPORT_SLACK_MS),
      ]);
      return callBrowser({ ...base, operation, op: params.op, args, timeoutMs, script }, signal);
    },
  };
}
