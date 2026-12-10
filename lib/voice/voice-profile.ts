export const CINEMATIC_BRITISH_INSTRUCTION = [
  'An original cinematic AI-assistant voice; do not imitate any real person,',
  'actor, or film character.',
  'Accent: crisp British Received Pronunciation (RP), unmistakably English,',
  'never American. Refined modern British English. Male-presenting, calm,',
  'controlled, highly articulate. Medium-low pitch, precise consonants,',
  'restrained warmth, quiet confidence, occasional subtle dry wit. 150-165 words',
  'per minute. Short deliberate pauses. Never theatrical, breathy, or',
  'announcer-like.',
].join(' ');

// The shipped v1 preview samples were measured at 48 kHz. Cove had the lowest
// median spectral centroid (~1.04 kHz) while retaining a medium-low ~133 Hz
// fundamental, making it the darkest supported starting point for this preset.
export const CINEMATIC_BASE_VOICE = 'cove';

/** Preserve an Auto picker selection across a fresh-draft id migration. The
 * resolved transport voice is call-specific and must not become a preference. */
export function realtimeVoiceNameForSettings(requestedVoice: string): string | null {
  const normalized = requestedVoice.trim();
  return normalized || null;
}

// OpenAI gpt-4o-mini-tts default voice. Steerable but stays American-accented,
// so this is the least "British JARVIS" of the three providers.
export const DEFAULT_VOICE_TTS_VOICE = 'cedar';

// ElevenLabs defaults. Flash v2.5 is the low-latency (~75 ms) streaming model;
// "George" is a deep British male preset — the closest stock voice to the
// cinematic assistant persona. Both overridable via env.
export const DEFAULT_ELEVENLABS_VOICE_ID = 'JBFqnCBsd6RMkjVDRZzb';
export const DEFAULT_ELEVENLABS_MODEL = 'eleven_flash_v2_5';
