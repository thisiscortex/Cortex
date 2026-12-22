'use strict';

// WebRTC offer in, answer out. The renderer owns the media.
const crypto = require('crypto');

const ENDPOINT = 'https://android.chat.openai.com/realtime/wm?instant_connect=1&dcid=0&log_call=1&model_slug=gpt-6-2-instant';

function sessionConfig(locale, conversation) {
  return {
    // Continue the ChatGPT conversation the text turns and earlier calls share.
    ...(conversation?.id && conversation.head ? { conversation_id: conversation.id, parent_message_id: conversation.head } : {}),
    voice: 'cove', voice_session_id: crypto.randomUUID(), user_locale: locale, chat_mode: 'chat',
    backend_model: 'gpt-6-2-instant', voice_training_allowed: false, voice_mode: 'wingman',
    backend_reasoning_effort: 'instant', video_training_allowed: false, system_prompt_type: 'default',
    system_hints: [], timezone_offset_min: new Date().getTimezoneOffset(),
    timezone: Intl.DateTimeFormat().resolvedOptions().timeZone,
    // `true` is refused with "Session access denied": calls stay in ChatGPT history.
    history_and_training_disabled: false, deprecate_celsius: true, local_function_names: [],
    avm_for_video_fallback: false, voice_promo_protocol_version: 1, allow_regional_voice_upgrade: true, model_slug: '',
  };
}

async function exchangeSdp({ api, offer, locale = 'en-US', conversation }) {
  if (typeof offer !== 'string' || !offer.startsWith('v=0') || offer.length > 100_000) throw new Error('Invalid SDP offer');
  const boundary = `----wm${crypto.randomBytes(8).toString('hex')}`;
  const part = (name, type, value) => `--${boundary}\r\nContent-Disposition: form-data; name="${name}"\r\nContent-Type: ${type}\r\n\r\n${value}\r\n`;
  const body = `${part('sdp', 'application/sdp', offer)}${part('session', 'application/json', JSON.stringify(sessionConfig(locale, conversation)))}--${boundary}--\r\n`;
  const { text } = await api.need('Starting the voice call', 'POST', ENDPOINT, {
    body,
    headers: { 'Content-Type': `multipart/form-data; boundary=${boundary}`, Accept: 'application/sdp', 'X-OpenAI-Target-Path': '/' },
  });
  return text;
}

module.exports = { exchangeSdp, sessionConfig };
