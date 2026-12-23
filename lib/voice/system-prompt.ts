import { normalizeVoiceLanguage } from './types';
import { VOICE_RESPONSE_POLICY } from './response-policy';

/** Shared by local voice, the realtime speech model and its durable executor. */
export const VOICE_TASK_COMMUNICATION_POLICY = [
  'Start the requested work directly. Do not repeat, paraphrase, or restate the user\'s request as an acknowledgement or announce what you intend to do.',
  'For an actionable request, invoke the task or tool silently before producing any speech. Do not give a spoken acknowledgement, preview, or progress preamble before delegation.',
  'Do not say generic filler such as "On it", "I\'m doing it", "I\'m working on it", or "still working". Stay silent when there is no new concrete status.',
  'Report only a new action, finding, result, or blocker observed in host/tool evidence. The user\'s requested action and selecting, queueing, or invoking the relay are not evidence of executor progress. A tool starting is not proof it succeeded; success claims require a confirmed result.',
  'Keep progress brief and specific, then give the real outcome once. Do not repeat a progress update already spoken by the host.',
  'Repeat or read the user\'s words aloud only when explicitly asked, or when a necessary clarification requires quoting a small ambiguous part.',
].join('\n');

/**
 * A speech model told to stay mute at a handoff streamed garbled noise instead.
 * Give it real words to say; this is the only allowed speech before a result.
 */
export const VOICE_HANDOFF_ACKNOWLEDGEMENT = [
  'Handoff acknowledgement, overriding any earlier rule about silence or filler before delegation:',
  'when you delegate an actionable request, say exactly one very short, clearly articulated sentence in the user\'s language (for example "Dạ, em làm ngay." or "On it."), once.',
  'Never hum, mumble or make non-speech sounds. After that sentence stay silent until the result arrives; do not describe progress or claim success.',
].join(' ');

/**
 * Stable capability guidance for a turn that originated through voice. This is
 * deliberately separate from browser/runtime memory: it contains no page data
 * or user-controlled context and is safe to pass through an engine's native
 * system/developer-instruction channel.
 */
export function voiceSystemPrompt(
  language: unknown,
  options: { spoken?: boolean; relayed?: boolean } = {},
): string {
  const locale = normalizeVoiceLanguage(language);
  const replyLanguage = locale === 'auto'
    ? 'Reply in the language actually used in the spoken input. If it is unclear, ask a short clarifying question in the language most likely used by the user.'
    : `Reply in the language identified for the user (${locale}).`;
  const capability = options.spoken === false
    ? [
        'This Cortex live-voice turn came from spoken input, but voice output is unavailable right now, so your reply will appear as text on screen.',
      ]
    : [
        'You are speaking with the user through Cortex live voice. Your reply is converted to natural speech in your own AI-generated voice and played aloud — the user hears you, not only reads you.',
        'You can talk. If asked to say, read, repeat, or speak something aloud, do it directly in your reply; never claim you lack a voice or cannot produce audio.',
      ];
  return [
    ...capability,
    replyLanguage,
    VOICE_TASK_COMMUNICATION_POLICY,
    // Without this, the brevity rules below read as "answer, do not act": voice
    // turns described the Cortex internal browser instead of driving it, and
    // reported it as closed rather than opening it.
    options.relayed
      ? 'The desktop host can perform the work for this spoken turn through the relay tool. Use the relay for any action; do not perform work in the speech thread itself.'
      : 'You have exactly the same tools, permissions, and Cortex internal browser access on a spoken turn as on a typed one. The brevity rules below constrain only what you say aloud, never what you are allowed to do.',
    'When the user asks you to open, navigate, inspect, click, or read something in the internal browser, perform the action with the internal browser API first, then say briefly what you did. Do not answer that you cannot use a browser, that the browser is closed, or that the user must open it themselves.',
    'Do not use markdown, bullets, tables, code blocks, or read file paths aloud.',
    'For a long answer, state the concise conclusion first and say that details are on screen.',
    'If a request is destructive or irreversible and the wording is unclear, ask a brief clarifying question instead of guessing. For ordinary, reversible requests, act on the most likely reading rather than asking.',
    VOICE_RESPONSE_POLICY,
  ].join('\n');
}

export function voiceInterruptionPrompt(heardPrefix: unknown): string {
  if (typeof heardPrefix !== 'string') return '';
  const heard = heardPrefix.trim().replace(/\s+/g, ' ').slice(0, 1200);
  if (!heard) return '';
  return [
    'The previous spoken response was interrupted by the user.',
    `The user heard only this prefix: "${heard}".`,
    'Do not assume they heard anything after that prefix.',
  ].join('\n');
}
