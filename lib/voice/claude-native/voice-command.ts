import type { ComputerBackend } from '@/lib/computer-backend';

/** The call controls Codex voice has as model tools; Claude voice has no tools. */
export type VoiceCommand =
  | { kind: 'end' }
  | { kind: 'jarvis_live' }
  | { kind: 'mute_microphone' }
  | { kind: 'deafen'; muted: boolean }
  | { kind: 'computer'; enabled: boolean; backend?: ComputerBackend };

const computer = (backend?: ComputerBackend, enabled = true): VoiceCommand => ({ kind: 'computer', enabled, backend });

const GO = '(?:(?:switch|change|go)(?: me)?(?: back)?(?: to| into)|back to|use|enable|turn on|open|start)';

// Only a whole utterance counts: anything longer is a request for the chat.
const COMMANDS: [RegExp, VoiceCommand][] = [
  [new RegExp(`^(?:${GO} )?jarvis live(?: mode)?$`), { kind: 'jarvis_live' }],
  [new RegExp(`^(?:${GO} )?(?:jarvis )?turbo(?: mode)?$`), computer('skydive-reverse')],
  [new RegExp(`^(?:(?:${GO}|back) )?jarvis normal(?: mode)?$`), computer('cua')],
  [/^(?:turn off|leave|exit|stop|disable|close) (?:jarvis )?turbo(?: mode)?$/, computer('cua')],
  [new RegExp(`^${GO} (?:the )?(?:cua|c u a)(?: driver)?$`), computer('cua')],
  [new RegExp(`^${GO} (?:the )?desk ?dive$`), computer('deskdive')],
  [new RegExp(`^${GO} (?:the )?open ?ai(?: computer(?: use)?)?$`), computer('openai')],
  [new RegExp(`^${GO} (?:the )?sky ?(?:dive )?reverse$`), computer('skydive-reverse')],
  [/^(?:turn on|enable|start) (?:the )?computer(?: use| control)?$/, computer()],
  [/^(?:turn off|disable|stop) (?:the )?computer(?: use| control)?$/, computer(undefined, false)],
  [/^(?:mute(?: (?:the |my )?(?:mic|microphone))?)$/, { kind: 'mute_microphone' }],
  [/^(?:deafen(?: yourself| (?:the )?output)?|mute (?:your voice|the sound|the speakers?|yourself))$/, { kind: 'deafen', muted: true }],
  [/^(?:undeafen(?: yourself| (?:the )?output)?|unmute (?:your voice|the sound|the speakers?|yourself))$/, { kind: 'deafen', muted: false }],
  [/^(?:(?:stop|end|close|exit|quit|turn off|shut down|disconnect)(?: the| this| our)? (?:(?:jarvis|cortex)(?: live)?(?: voice)?(?: call| mode)?|(?:live )?voice(?: call| mode| chat)?|call)|hang up(?: the call)?|goodbye,? (?:jarvis|cortex))$/, { kind: 'end' }],
];

// Recognition mangles "Jarvis" by accent ("Chavis Life", "Chavistobo"), so the
// name after a control verb is compared by how it sounds, not by its spelling.
const soundKey = (words: string) => words.replace(/[^a-z]/g, '')
  .replace(/^(?:ch|sh|dj|g|z)/, 'j')
  .replace(/([aeiou])r(?![aeiou])/g, '$1')
  .replace(/[bfp]/g, 'v')
  .replace(/(?!^)[aeiouwyh]/g, '')
  .replace(/(.)\1+/g, '$1');
// The sound key alone is too loose ("jobs tab"), so it must also open like "Jarv".
const LIKE_JARVIS = /^(?:ch|sh|dj|j|g|z)a+r?v/;
const NAMES = new Map(['jarvis live', 'jarvis turbo', 'jarvis normal', 'jarvis voice'].map((name) => [soundKey(name), name]));
// Heard for "Jarvis Live" and too far off to match by sound.
const MISHEARD_NAME = /\b(?:check ?list|travis)(?= (?:li(?:ve|fe|b)|voice|turbo|normal)\b)/g;
const CONTROL_NAME = new RegExp(`^((?:(?:${GO}|stop|close|end|exit|quit|leave|disable|turn off|shut down|disconnect) )?)(?:the )?(.+?)((?: mode)?)$`);

// The verb is mangled too ("Sweet to the Javis normal"), so a short utterance
// ending in a mode's name picks it, unless it asks about it or means leaving it.
const MODE_AT_END = /^(?!(?:what|how|why|when|is|are|does|do|did|should|explain|tell|describe|add|fix|remove|test|check|don't|not|stop|close|turn off|leave|exit|disable)\b)(?:\S+ ){0,3}(\S+) (turbo|normal)(?: mode)?$/;

function restoreName(spoken: string): string {
  return spoken.replace(MISHEARD_NAME, 'jarvis').replace(CONTROL_NAME, (whole, verb: string, name: string, mode: string) => {
    const known = name.split(' ').length <= 3 && LIKE_JARVIS.test(name) ? NAMES.get(soundKey(name)) : undefined;
    return known ? `${verb}${known}${mode}` : whole;
  });
}

export function parseVoiceCommand(text: string): VoiceCommand | null {
  const spoken = text.toLowerCase()
    .replace(/[.!?…]+$/u, '').replace(/\s+/g, ' ').trim()
    .replace(/^(?:hey )?(?:jarvis|cortex), /, '')
    .replace(/^(?:(?:please|can you|could you) )+/, '')
    .replace(/(?:,? (?:please|now|for me))+$/, '');
  const command = restoreName(spoken);
  const [, name, mode] = MODE_AT_END.exec(command) ?? [];
  if (name && LIKE_JARVIS.test(name) && NAMES.has(soundKey(`${name} ${mode}`))) {
    return computer(mode === 'turbo' ? 'skydive-reverse' : 'cua');
  }
  return COMMANDS.find(([pattern]) => pattern.test(command))?.[1] ?? null;
}
