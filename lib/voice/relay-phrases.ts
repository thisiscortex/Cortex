export type RelayPhraseKind = 'milestone' | 'heartbeat' | 'finishing';
export type RelayLocale = 'en';
export type RelayPersona = 'cortex' | 'jarvis';

export type SafeSpeechFragment = string & { readonly __safeSpeech: unique symbol };

const MAX_SPEECH_CHARS = 90;

const PHRASES: Record<RelayLocale, Record<RelayPersona, Record<Exclude<RelayPhraseKind, 'finishing'>, readonly string[]>>> = {
  en: {
    cortex: {
      milestone: ['{activity}.'],
      heartbeat: ['{activity}.'],
    },
    jarvis: {
      milestone: ['{activity}.'],
      heartbeat: ['{activity}.'],
    },
  },
};

export function relayLocale(_request: string): RelayLocale {
  return 'en';
}

function safeActivity(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const clean = value.trim().replace(/\s+/g, ' ');
  if (!clean || clean.length > 48 || /(?:[\\/]|--|https?:|#|\bsk-[\w-]+)/i.test(clean)) return null;
  return /^[\p{L}\p{N} ._(),'’—-]+$/u.test(clean) ? clean : null;
}

function asSafeSpeech(value: string): SafeSpeechFragment | null {
  const clean = value.trim().replace(/\s+/g, ' ');
  if (!clean || clean.length > MAX_SPEECH_CHARS || clean.includes('?')) return null;
  if (/(?:[\\/]|https?:|\bsk-[\w-]+)/i.test(clean)) return null;
  return clean as SafeSpeechFragment;
}

export function fixedApprovalSpeech(locale: RelayLocale): SafeSpeechFragment {
  void locale;
  return 'Cortex needs approval — review the card on screen.' as SafeSpeechFragment;
}

export function relayPhrase(input: {
  kind: RelayPhraseKind;
  locale: RelayLocale;
  persona: RelayPersona;
  activity?: string;
  variant: number;
}): SafeSpeechFragment | null {
  // Completion belongs to the authoritative executor result, never a filler line.
  if (input.kind === 'finishing') return null;
  const options = PHRASES[input.locale][input.persona][input.kind];
  const template = options[Math.abs(input.variant) % options.length];
  const activity = safeActivity(input.activity);
  if (!activity) return null;
  return asSafeSpeech(template.replace('{activity}', activity));
}

export function safeSpeechText(value: SafeSpeechFragment): string {
  return value;
}

/** Fixed transport status, never a claim that a provider task completed. */
export function fixedRecoverySpeech(locale: RelayLocale): SafeSpeechFragment {
  void locale;
  return 'Voice is connected again. Work in the chat is preserved; please continue.' as SafeSpeechFragment;
}
