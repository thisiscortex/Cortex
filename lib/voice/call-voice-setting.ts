import fs from 'node:fs';
import path from 'node:path';
import { CORTEX_DATA_DIR } from '@/lib/paths';

// Outside the app bundle, so an update keeps the choice and the files.
export const callAssistantRoot = (): string => path.join(CORTEX_DATA_DIR, 'call-assistant');

const settingsPath = (root: string): string => path.join(root, 'call-voice.json');

/** The one folder Claude voice calls work in. */
export interface CallTaskFolder { folder: string; allowWrite: boolean }

/** What one call may reach inside it: `folder` to work in, `shared` to read. */
export interface CallTaskScope { folder: string; shared: string | null; allowWrite: boolean }

// A permission rule cannot name a path holding these, so writes stay off there.
const RULE_UNSAFE = /[()*?[\]{}]/;

/**
 * `shared/` is read by every call; `contacts/<number>/` only by calls with that
 * number. A caller with no known number gets `shared/` alone, read only.
 */
export function callTaskScope(tasks: CallTaskFolder, phoneNumber: string | null): CallTaskScope | null {
  const inside = (...parts: string[]): string | null => {
    const dir = path.join(tasks.folder, ...parts);
    fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
    // A link planted there must not move a call somewhere else.
    return fs.realpathSync(dir) === dir ? dir : null;
  };
  try {
    const shared = inside('shared');
    if (!phoneNumber || !/^\+[1-9][0-9]{7,14}$/.test(phoneNumber)) {
      return shared ? { folder: shared, shared: null, allowWrite: false } : null;
    }
    const own = inside('contacts', phoneNumber);
    if (!own || !shared) return null;
    return { folder: own, shared, allowWrite: tasks.allowWrite && !RULE_UNSAFE.test(shared) };
  } catch {
    return null;
  }
}

interface Saved { allowWrite?: unknown }

function read(root: string): Saved {
  try {
    return JSON.parse(fs.readFileSync(settingsPath(root), 'utf8')) ?? {};
  } catch {
    return {};
  }
}

function write(root: string, value: Saved): void {
  fs.mkdirSync(root, { recursive: true, mode: 0o700 });
  fs.writeFileSync(settingsPath(root), JSON.stringify(value), { mode: 0o600 });
}

/** The calls' folder with its `shared/` in place, or null when it cannot be made. */
export function callTaskFolder(root = callAssistantRoot()): CallTaskFolder | null {
  try {
    fs.mkdirSync(path.join(root, 'shared'), { recursive: true, mode: 0o700 });
    return { folder: fs.realpathSync(root), allowWrite: read(root).allowWrite === true };
  } catch {
    return null;
  }
}

export function setCallTaskWrite(allowWrite: boolean, root = callAssistantRoot()): void {
  write(root, { ...read(root), allowWrite });
}
