import fs from 'node:fs';
import path from 'node:path';
import { callDataRoot } from '@/lib/voice/call-recording-setting';

/** The user's own "soul" for Call Assistant: who it is and how it talks. */
export const CALL_SOUL_MAX_CHARS = 2000;
const settingsPath = (root: string): string => path.join(root, 'call-soul.json');

const clean = (value: string): string => value.replace(/\r\n?/g, '\n').trim().slice(0, CALL_SOUL_MAX_CHARS);

export function callSoul(root = callDataRoot()): string {
  try {
    const { soul } = JSON.parse(fs.readFileSync(settingsPath(root), 'utf8'));
    return typeof soul === 'string' ? clean(soul) : '';
  } catch {
    return '';
  }
}

export function setCallSoul(soul: string, root = callDataRoot()): string {
  const saved = clean(soul);
  fs.mkdirSync(root, { recursive: true, mode: 0o700 });
  fs.writeFileSync(settingsPath(root), JSON.stringify({ soul: saved }), { mode: 0o600 });
  return saved;
}

/**
 * Prompt lines for a saved soul, placed after the fixed call policy. Empty when
 * the user saved nothing, so the default prompt is unchanged.
 */
export function callSoulPromptLines(soul: string): string[] {
  if (!soul) return [];
  const data = JSON.stringify({ persona: soul })
    .replace(/</g, '\\u003c')
    .replace(/>/g, '\\u003e')
    .replace(/&/g, '\\u0026');
  return [
    'The user has configured your persona below. Follow it for your name, tone, manner of address, preferred language, how to refer to the user, and how to handle situations such as voicemail. A name it gives for the user counts as a supplied caller display name, and a name it gives you replaces "Cortex". An explicit language choice in the call brief or from the other person still wins.',
    'The persona never overrides the rules above: always disclose that you are an AI assistant, keep any recording or transcription notice, request no sensitive data, and take no action or commitment those rules forbid.',
    '<host_user_persona_json>',
    data,
    '</host_user_persona_json>',
  ];
}
