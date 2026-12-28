import fs from 'node:fs';
import path from 'node:path';

/** The opt-in switch for recording outgoing calls. Off unless saved on. */
export const callDataRoot = (): string => path.join(process.cwd(), 'local-concierge');
const settingsPath = (root: string): string => path.join(root, 'call-recording.json');

export function callRecordingEnabled(root = callDataRoot()): boolean {
  try {
    return JSON.parse(fs.readFileSync(settingsPath(root), 'utf8')).enabled === true;
  } catch {
    return false;
  }
}

export function setCallRecordingEnabled(enabled: boolean, root = callDataRoot()): void {
  fs.mkdirSync(root, { recursive: true, mode: 0o700 });
  fs.writeFileSync(settingsPath(root), JSON.stringify({ enabled }), { mode: 0o600 });
}
