// Curated Callbot .env keys exposed as a sectioned form. Mirrors the app's own
// canonical template (scripts/setup-ready.js defaultEnvFileText in ~/CallBot):
// the same grouping the app ships, so the UI stays aligned with upstream.
//
// No node imports — safe to import from client components as well as server code.

export type CallbotFieldType = 'text' | 'secret' | 'boolean' | 'number' | 'select' | 'textarea';

export interface CallbotField {
  key: string;
  label: string;
  type: CallbotFieldType;
  options?: string[];
  /** Adds locally detected audio or video devices to the select options. */
  optionsFrom?: 'audio' | 'video';
  /** Adds an explicit empty option, used when no device override is desired. */
  allowEmpty?: boolean;
  help?: string;
  /** Cortex auto-detects a value for this field on the machine (e.g. a CLI
   *  path); the config API returns it under `detected[key]`. When the saved
   *  config has no value, the form pre-fills the detected one. */
  detectable?: boolean;
  /** Static default the form pre-fills when the saved config has no value
   *  (and there's no machine-detected value). */
  defaultValue?: string;
}

export interface CallbotFieldGroup {
  id: string;
  title: string;
  /** One-line description of what the section controls. */
  blurb?: string;
  fields: CallbotField[];
}

export const CALLBOT_FIELD_GROUPS: CallbotFieldGroup[] = [
  {
    id: 'codex',
    title: 'Codex / text replies',
    blurb: 'The CLI and prompt used to answer WhatsApp & Telegram text messages.',
    fields: [
      { key: 'CODEX_COMMAND', label: 'Codex CLI path', type: 'text', detectable: true },
      { key: 'CODEX_MODEL', label: 'Codex model', type: 'text', defaultValue: '' },
      { key: 'SYSTEM_PROMPT', label: 'Text-reply system prompt', type: 'textarea' },
      { key: 'FALLBACK_REPLY_MESSAGE', label: 'Fallback reply message', type: 'text' },
    ],
  },
  {
    id: 'elevenlabs',
    title: 'ElevenLabs',
    blurb: 'Conversational-AI voice for calls. The API key is stored locally only.',
    fields: [
      { key: 'ELEVENLABS_API_KEY', label: 'API key', type: 'secret' },
      { key: 'ELEVENLABS_INBOUND_AGENT_ID', label: 'Inbound agent ID', type: 'text' },
      { key: 'ELEVENLABS_OUTBOUND_AGENT_ID', label: 'Outbound agent ID', type: 'text' },
      { key: 'ELEVENLABS_VOICE_ID', label: 'Voice ID', type: 'text' },
      { key: 'ELEVENLABS_MODEL_ID', label: 'TTS model ID', type: 'text' },
    ],
  },
  {
    id: 'telegram',
    title: 'Telegram account (MTProto)',
    blurb: 'User-account credentials from my.telegram.org — not a bot token.',
    fields: [
      { key: 'TELEGRAM_MTPROTO_ENABLED', label: 'Enable Telegram', type: 'boolean' },
      { key: 'TELEGRAM_API_ID', label: 'API ID', type: 'text' },
      { key: 'TELEGRAM_API_HASH', label: 'API hash', type: 'secret' },
      { key: 'TELEGRAM_PHONE_NUMBER', label: 'Phone number', type: 'text', help: 'E.164 format, e.g. +15555555555' },
      { key: 'TELEGRAM_SESSION_FILE', label: 'Session file', type: 'text', help: 'Leave blank for the app-managed session.' },
    ],
  },
  {
    id: 'whatsapp-audio',
    title: 'WhatsApp & audio',
    blurb: 'Stable defaults keep the high-quality voice route selected.',
    fields: [
      { key: 'CALL_INPUT_DEVICE', label: 'WhatsApp microphone bridge', type: 'select', options: ['WA Bot Mic 2ch'], optionsFrom: 'audio', defaultValue: 'WA Bot Mic 2ch' },
      { key: 'WHATSAPP_CALL_CAPTURE_DEVICE', label: 'WhatsApp capture device', type: 'select', options: ['WA Bot Mic 2ch'], optionsFrom: 'audio', defaultValue: 'WA Bot Mic 2ch' },
      { key: 'CALL_TTS_OUTPUT_DEVICE', label: 'Agent audio output', type: 'select', options: ['WA Agent 2ch'], optionsFrom: 'audio', defaultValue: 'WA Agent 2ch' },
      { key: 'CALL_OUTPUT_DEVICE', label: 'Mac speaker', type: 'select', optionsFrom: 'audio', allowEmpty: true, help: 'Leave blank to keep current speaker.' },
      { key: 'WHATSAPP_CALL_VIDEO_INPUT_DEVICE', label: 'WhatsApp camera', type: 'select', options: ['UGREEN 25854'], optionsFrom: 'video', defaultValue: 'UGREEN 25854' },
      { key: 'CALL_VIDEO_INPUT_DEVICE', label: 'Default video camera', type: 'select', options: ['UGREEN 25854'], optionsFrom: 'video', defaultValue: 'UGREEN 25854' },
      { key: 'TELEGRAM_CALL_VIDEO_INPUT_DEVICE', label: 'Telegram video camera', type: 'select', options: ['OBS Virtual Camera'], optionsFrom: 'video', defaultValue: 'OBS Virtual Camera' },
      { key: 'CALL_KIND', label: 'Default call mode', type: 'select', options: ['voice', 'video'], defaultValue: 'video' },
      { key: 'CALL_VOICE_AGENT_ENABLED', label: 'Answer voice calls with the agent', type: 'boolean' },
    ],
  },
  {
    id: 'outbound-list',
    title: 'Outbound call list',
    blurb: 'Choose the contact source and parser used for scheduled outbound calls.',
    fields: [
      { key: 'OUTBOUND_SOURCE_URI', label: 'Source URL or file', type: 'text', help: 'Google Sheet URL or a local CSV, TSV, JSON, TXT, or Excel file.' },
      { key: 'OUTBOUND_SOURCE_TYPE', label: 'Source type', type: 'select', options: ['auto', 'csv', 'tsv', 'json', 'xlsx', 'txt'], defaultValue: 'auto' },
      { key: 'OUTBOUND_SOURCE_SHEET', label: 'Sheet name', type: 'text', help: 'Optional for Excel workbooks.' },
      { key: 'OUTBOUND_SOURCE_PARSER', label: 'Parser', type: 'select', options: ['local', 'auto', 'codex', 'claude'], defaultValue: 'local' },
      { key: 'OUTBOUND_SOURCE_CODEX_COMMAND', label: 'Codex parser command', type: 'text', help: 'Leave blank to use the configured Codex command.' },
      { key: 'OUTBOUND_SOURCE_CLAUDE_COMMAND', label: 'Claude parser command', type: 'text', help: 'Optional.' },
    ],
  },
  {
    id: 'voice-agent',
    title: 'Voice agent',
    blurb: 'How the live call agent behaves once a call is answered.',
    fields: [
      { key: 'CALL_AGENT_ENGINE', label: 'Engine', type: 'select', options: ['elevenlabs', 'codex-realtime', 'claude-voice'] },
      { key: 'CALL_ELEVENLABS_ENABLED', label: 'Use ElevenLabs realtime', type: 'boolean' },
      { key: 'CALL_AGENT_SYSTEM_PROMPT', label: 'Voice agent system prompt', type: 'textarea' },
      { key: 'CALL_GREETING_TEXT', label: 'Greeting text', type: 'text' },
      { key: 'CALL_AGENT_MAX_SECONDS', label: 'Max call length (seconds)', type: 'number' },
    ],
  },
  {
    id: 'call-behavior',
    title: 'Call answering',
    blurb: 'Which calls are answered and how the app clicks the native call UI.',
    fields: [
      { key: 'CALL_AUTOMATION_ENABLED', label: 'Auto-answer calls', type: 'boolean' },
      { key: 'IGNORE_GROUP_CALLS', label: 'Ignore group calls', type: 'boolean' },
      { key: 'CALL_TRUSTED_NUMBER', label: 'Trusted number', type: 'text', help: 'International format (+1...). Can run commands with full access. Once Cortex Reflex has its own trusted numbers, those replace this one.' },
      { key: 'CALL_TTS_ENABLED', label: 'Speak greeting (TTS)', type: 'boolean' },
      { key: 'CALL_AUTO_HANGUP_ENABLED', label: 'Auto hang up on farewell', type: 'boolean' },
      {
        key: 'CALL_ACCEPT_METHOD',
        label: 'Accept method',
        type: 'select',
        options: ['applescript', 'image-first', 'image-fallback'],
        help: 'applescript = Accessibility first (recommended).',
      },
    ],
  },
  {
    id: 'video',
    title: 'Avatar output',
    blurb: 'Configure the persona and OBS rendering used for video calls.',
    fields: [
      { key: 'CALL_VIDEO_AVATAR_SOURCE', label: 'Video persona source', type: 'select', options: ['talkinghead', 'deep-live-cam'], defaultValue: 'talkinghead' },
      { key: 'CALL_TALKINGHEAD_PROJECTOR_DISPLAY_NAME', label: 'Capture-card display', type: 'text' },
      { key: 'WHATSAPP_OBS_PROFILE_NAME', label: 'WhatsApp OBS profile', type: 'text', defaultValue: 'WhatsApp Capture Card' },
      { key: 'WHATSAPP_OBS_SCENE_COLLECTION_NAME', label: 'WhatsApp OBS scene collection', type: 'text', defaultValue: 'WhatsApp Capture Card' },
      { key: 'TELEGRAM_OBS_PROFILE_NAME', label: 'Telegram OBS profile', type: 'text', defaultValue: 'Telegram Virtual Camera' },
      { key: 'TELEGRAM_OBS_SCENE_COLLECTION_NAME', label: 'Telegram OBS scene collection', type: 'text', defaultValue: 'Telegram Virtual Camera' },
      { key: 'DEEP_LIVE_CAM_DIR', label: 'Deep-Live-Cam folder', type: 'text', help: 'Leave blank to use the app data folder.' },
      { key: 'DEEP_LIVE_CAM_EXECUTION_PROVIDER', label: 'Deep-Live-Cam provider', type: 'select', options: ['coreml', 'cpu', 'cuda'], defaultValue: 'coreml' },
      { key: 'DEEP_LIVE_CAM_CONSENT_CONFIRMED', label: 'Use only an owned or explicitly consented face source', type: 'boolean' },
      { key: 'CALL_OBS_USE_BROWSER_SOURCE', label: 'Render avatar in OBS browser source', type: 'boolean' },
      { key: 'CALL_TALKINGHEAD_PREFLIGHT_ENABLED', label: 'Run video readiness preflight', type: 'boolean' },
      { key: 'CALL_TALKINGHEAD_HARDWARE_PROJECTOR_ENABLED', label: 'Hardware projector fallback', type: 'boolean' },
    ],
  },
  {
    id: 'audio-route',
    title: 'Audio runtime',
    blurb: 'Capture and restore behavior for the configured call route.',
    fields: [
      {
        key: 'CALL_AUDIO_CAPTURE_ENGINE',
        label: 'Caller capture engine',
        type: 'select',
        options: ['coreaudio', 'bridge', 'screencapturekit', 'avfoundation'],
      },
      { key: 'CALL_AUDIO_RESTORE', label: 'Restore audio route after call', type: 'boolean' },
    ],
  },
];

export const CALLBOT_SECRET_KEYS = new Set(['ELEVENLABS_API_KEY', 'TELEGRAM_API_HASH']);

export const CALLBOT_CURATED_KEYS = new Set(
  CALLBOT_FIELD_GROUPS.flatMap((group) => group.fields.map((field) => field.key)),
);

export function findCallbotField(key: string): CallbotField | undefined {
  for (const group of CALLBOT_FIELD_GROUPS) {
    const field = group.fields.find((f) => f.key === key);
    if (field) return field;
  }
  return undefined;
}
