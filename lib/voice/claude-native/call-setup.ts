/**
 * Claude voice has no model tools and ignores a silent note's instructions, but
 * follows a turn of the conversation. Each call therefore opens with one typed,
 * hidden setup turn, and a call control is the model saying its fixed sentence.
 */
import { SETUP_MARK } from '../../../packages/claude-voice/marks.mjs';
import type { VoiceCommand } from './voice-command';

// The mark keeps the typed turn's echo from being shown or saved.
export { SETUP_MARK };

const CONTROLS: { when: string; say: string; command: VoiceCommand }[] = [
  { when: 'open Jarvis Live, the screen-aware panel', say: 'Opening Jarvis Live.', command: { kind: 'jarvis_live' } },
  { when: 'switch to Jarvis Turbo', say: 'Switching to Turbo.', command: { kind: 'computer', enabled: true, backend: 'skydive-reverse' } },
  { when: 'go back to Jarvis normal', say: 'Switching to normal.', command: { kind: 'computer', enabled: true, backend: 'cua' } },
  { when: 'use DeskDive for computer use', say: 'Switching to DeskDive.', command: { kind: 'computer', enabled: true, backend: 'deskdive' } },
  { when: 'use OpenAI computer use', say: 'Switching to OpenAI computer use.', command: { kind: 'computer', enabled: true, backend: 'openai' } },
  { when: 'turn computer use on', say: 'Turning computer use on.', command: { kind: 'computer', enabled: true, backend: undefined } },
  { when: 'turn computer use off', say: 'Turning computer use off.', command: { kind: 'computer', enabled: false, backend: undefined } },
  { when: 'mute the microphone', say: 'Muting the microphone.', command: { kind: 'mute_microphone' } },
  { when: 'silence your voice (deafen)', say: 'Muting my voice.', command: { kind: 'deafen', muted: true } },
  { when: 'hear your voice again (undeafen)', say: 'Unmuting my voice.', command: { kind: 'deafen', muted: false } },
  { when: 'end or leave the call', say: 'Ending the call.', command: { kind: 'end' } },
];

export function claudeVoiceSetup(context: string): string {
  return `${SETUP_MARK} You are Jarvis, the voice of the Cortex app. ${context} `
    + 'The user may speak with an accent and speech recognition may garble names, so interpret by how words sound. '
    + 'You control the call by saying an exact sentence, which Cortex detects and carries out. When the user asks '
    + 'for one of these, reply with exactly that English sentence and nothing else, and do not forward it to the agent:\n'
    + CONTROLS.map(({ when, say }) => `- ${when}: "${say}"`).join('\n')
    + '\nA question about these features is not a request: answer it. Never say one of these sentences otherwise. '
    + 'Forward everything else that needs work to the agent as usual.';
}

const spoken = (text: string) => text.toLowerCase().replace(/[.!…]+$/u, '').replace(/\s+/g, ' ').trim();

/** The control the voice model confirmed, when its whole line is that sentence. */
export function confirmedVoiceCommand(line: string): VoiceCommand | null {
  return CONTROLS.find(({ say }) => spoken(say) === spoken(line))?.command ?? null;
}
