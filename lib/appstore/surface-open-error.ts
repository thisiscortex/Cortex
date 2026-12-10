import { DOCKER_MISSING_MESSAGE, DOCKER_NOT_RUNNING_MESSAGE } from './engine/preflight';

/**
 * The message Cortex shows when an app's `openPath` refuses to open.
 *
 * An app reports Docker trouble with a code, not wording: `docker_missing` or
 * `docker_not_running` (Docker Desktop stopped, or launched and still starting).
 * Those become the engine's own Docker messages, which the Store card already
 * turns into Install / Start Docker. Anything else keeps the app's words.
 */
export const APP_OPEN_DOCKER_CODES = {
  docker_missing: DOCKER_MISSING_MESSAGE,
  docker_not_running: DOCKER_NOT_RUNNING_MESSAGE,
} as const satisfies Record<string, string>;

export function appOpenErrorMessage(body: { error?: unknown; code?: unknown }): string {
  if (typeof body.code === 'string' && Object.prototype.hasOwnProperty.call(APP_OPEN_DOCKER_CODES, body.code)) {
    return APP_OPEN_DOCKER_CODES[body.code as keyof typeof APP_OPEN_DOCKER_CODES];
  }
  return typeof body.error === 'string' && body.error.trim() ? body.error : 'The app did not return an open URL.';
}
