import fs from 'fs';
import path from 'path';
import { CLAUDE_REMOTE_CONTROL_CONFIG_FILE } from '../paths';
import {
  REMOTE_CONTROL_PERMISSION_MODES,
  REMOTE_CONTROL_SPAWN_MODES,
  type RemoteControlConfig,
  type RemoteControlPermissionMode,
  type RemoteControlSpawnMode,
} from './types';

export const DEFAULT_REMOTE_CONTROL_CONFIG: RemoteControlConfig = {
  enabled: false,
  directory: null,
  spawnMode: 'same-dir',
  permissionMode: 'default',
};

function isSpawnMode(value: unknown): value is RemoteControlSpawnMode {
  return typeof value === 'string' && (REMOTE_CONTROL_SPAWN_MODES as readonly string[]).includes(value);
}

function isPermissionMode(value: unknown): value is RemoteControlPermissionMode {
  return typeof value === 'string' && (REMOTE_CONTROL_PERMISSION_MODES as readonly string[]).includes(value);
}

/** Only an absolute path without control characters is accepted; anything else reads as unset. */
export function normalizeRemoteControlDirectory(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  if (!trimmed || /[\u0000-\u001f]/.test(trimmed) || !path.isAbsolute(trimmed)) return null;
  return path.resolve(trimmed);
}

export function normalizeRemoteControlConfig(value: unknown): RemoteControlConfig {
  const raw = (value && typeof value === 'object' ? value : {}) as Record<string, unknown>;
  return {
    enabled: raw.enabled === true,
    directory: normalizeRemoteControlDirectory(raw.directory),
    spawnMode: isSpawnMode(raw.spawnMode) ? raw.spawnMode : DEFAULT_REMOTE_CONTROL_CONFIG.spawnMode,
    permissionMode: isPermissionMode(raw.permissionMode) ? raw.permissionMode : DEFAULT_REMOTE_CONTROL_CONFIG.permissionMode,
  };
}

export function loadRemoteControlConfig(file = CLAUDE_REMOTE_CONTROL_CONFIG_FILE): RemoteControlConfig {
  try {
    return normalizeRemoteControlConfig(JSON.parse(fs.readFileSync(file, 'utf8')));
  } catch {
    return { ...DEFAULT_REMOTE_CONTROL_CONFIG };
  }
}

export function saveRemoteControlConfig(config: RemoteControlConfig, file = CLAUDE_REMOTE_CONTROL_CONFIG_FILE): RemoteControlConfig {
  const normalized = normalizeRemoteControlConfig(config);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(normalized, null, 2));
  fs.renameSync(tmp, file);
  return normalized;
}
