import path from 'node:path';
import { normalizeEngineKind } from '@/lib/engines';
import { chatToolServerNames } from './agent-tools';

/** How Cortex introduces the current chat to the Claude voice model. */
export async function claudeVoiceAgent(provider: unknown, cwd: unknown): Promise<{ name: string; note: string }> {
  const kind = normalizeEngineKind(typeof provider === 'string' ? provider : null) ?? 'claude';
  const name = kind === 'claude' ? 'Claude Code' : kind === 'codex' ? 'Codex' : 'Coding agent';
  const folder = typeof cwd === 'string' && cwd ? path.basename(cwd).slice(0, 80) : '';
  const tools = await chatToolServerNames(kind);
  const known = tools.length
    ? ` ${name} has these tool servers (MCP): ${tools.join(', ')}. Speech recognition may garble their names, `
      + 'so when a word sounds like one of them, take it to mean that one.'
    : '';
  return {
    name,
    note: `${name} works in the chat open on the user's screen${folder ? `, in the project "${folder}"` : ''}. `
      + 'It reads the project files and, where its permission mode allows, changes them and runs commands, '
      + 'one request at a time. You see none of its work except the reports it returns. Its permission prompts '
      + 'are answered on the screen. Cortex itself carries out call controls the moment they are said '
      + '(end the call, mute, deafen, open Jarvis Live, Jarvis Turbo or Jarvis normal, computer use on or off): '
      + 'acknowledge them briefly, never say you cannot do them.'
      + known,
  };
}
