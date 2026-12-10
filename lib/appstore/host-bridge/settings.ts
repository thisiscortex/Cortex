import { atomicWriteJson, readJsonFile } from '../fs';
import { appPaths } from '../paths';
import { HostCallError, type HostCallContext, type HostHandlers } from './capabilities';

/**
 * Default `settings.*` handlers, backed by a Cortex-owned JSON file per app.
 *
 * These are wired by default rather than injected because they need no Cortex
 * subsystem — only a file the app is not allowed to write directly. Every path
 * is derived from `context.appId`, which comes from the token grant, so an app
 * cannot name another app's settings no matter what it sends.
 */

const MAX_KEY_LENGTH = 128;
const MAX_VALUE_BYTES = 32 * 1024;
const MAX_KEYS = 256;
const SAFE_KEY = /^[A-Za-z0-9][A-Za-z0-9._-]*$/;

type SettingsRecord = Record<string, unknown>;

function requireKey(params: Record<string, unknown>): string {
  const key = params.key;
  if (typeof key !== 'string' || !key || key.length > MAX_KEY_LENGTH || !SAFE_KEY.test(key)) {
    throw new HostCallError('The settings key is invalid.', 'invalid_settings_key', 400);
  }
  return key;
}

function read(appId: string): SettingsRecord {
  return readJsonFile<SettingsRecord>(appPaths(appId).settingsFile) ?? {};
}

export function appSettingsHandlers(): HostHandlers {
  return {
    'settings.get': (params, context: HostCallContext) => {
      const key = requireKey(params);
      const value = read(context.appId)[key];
      return { key, value: value === undefined ? null : value, present: value !== undefined };
    },

    'settings.list': (_params, context: HostCallContext) => ({ settings: read(context.appId) }),

    'settings.set': (params, context: HostCallContext) => {
      const key = requireKey(params);
      if (!('value' in params)) {
        throw new HostCallError('The settings value is missing.', 'invalid_settings_value', 400);
      }
      const { value } = params;
      const settings = read(context.appId);

      // Deleting is setting to null, so an app can undo a write without a
      // second permission or a second method.
      if (value === null) {
        delete settings[key];
      } else {
        let encoded: string;
        try {
          encoded = JSON.stringify(value) ?? '';
        } catch {
          throw new HostCallError('The settings value is not serialisable.', 'invalid_settings_value', 400);
        }
        if (Buffer.byteLength(encoded, 'utf8') > MAX_VALUE_BYTES) {
          throw new HostCallError('The settings value is too large.', 'settings_value_too_large', 413);
        }
        if (!(key in settings) && Object.keys(settings).length >= MAX_KEYS) {
          throw new HostCallError('The app has too many settings.', 'settings_full', 409);
        }
        settings[key] = value;
      }

      atomicWriteJson(appPaths(context.appId).settingsFile, settings);
      return { key, stored: value !== null };
    },
  };
}
