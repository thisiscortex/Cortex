import fs from 'node:fs';
import path from 'node:path';
import { callDataRoot } from '@/lib/voice/call-recording-setting';

/** Which service speaks on Call Assistant calls. Codex Realtime unless saved otherwise. */
export type CallVoice = 'codex' | 'claude';

const settingsPath = (root: string): string => path.join(root, 'call-voice.json');

export function callVoice(root = callDataRoot()): CallVoice {
  try {
    return JSON.parse(fs.readFileSync(settingsPath(root), 'utf8')).voice === 'claude' ? 'claude' : 'codex';
  } catch {
    return 'codex';
  }
}

export function setCallVoice(voice: CallVoice, root = callDataRoot()): void {
  fs.mkdirSync(root, { recursive: true, mode: 0o700 });
  fs.writeFileSync(settingsPath(root), JSON.stringify({ voice }), { mode: 0o600 });
}
