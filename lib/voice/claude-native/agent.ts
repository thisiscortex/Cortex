import path from 'node:path';
import { normalizeEngineKind } from '@/lib/engines';

/** How Cortex introduces the current chat to the Claude voice model. */
export function claudeVoiceAgent(provider: unknown, cwd: unknown): { name: string; note: string } {
  const kind = normalizeEngineKind(typeof provider === 'string' ? provider : null) ?? 'claude';
  const name = kind === 'claude' ? 'Claude Code' : kind === 'codex' ? 'Codex' : 'Coding agent';
  const folder = typeof cwd === 'string' && cwd ? path.basename(cwd).slice(0, 80) : '';
  return {
    name,
    note: `${name} works in the chat open on the user's screen${folder ? `, in the project "${folder}"` : ''}. `
      + 'It reads the project files and, where its permission mode allows, changes them and runs commands, '
      + 'one request at a time. You see none of its work except the reports it returns. Its permission prompts '
      + 'are answered on the screen.',
  };
}
