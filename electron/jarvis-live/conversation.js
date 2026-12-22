'use strict';

// One ChatGPT conversation shared by typed messages and voice calls, like the
// ChatGPT mobile app: text turns go through the ordinary conversation endpoint,
// a call continues from the conversation's head, and both land in one history.
const crypto = require('crypto');
const { API_BASE } = require('./api');

const SEND_URL = 'https://android.chat.openai.com/backend-api/f/conversation';

/** Speech transcripts and typed text both live in `content.parts`. */
function textOf(message) {
  const parts = Array.isArray(message?.content?.parts) ? message.content.parts : [];
  return parts.map((part) => (typeof part === 'string' ? part : typeof part?.text === 'string' ? part.text : '')).join('').trim();
}

function visible(message) {
  return Boolean(message) && ['user', 'assistant'].includes(message.author?.role)
    && (message.recipient ?? 'all') === 'all' && !message.metadata?.is_visually_hidden_from_conversation;
}

function createConversation({ api, store, emit = () => {}, log = () => {} }) {
  let sending = null;

  const state = () => store.read().conversation || null;
  /** Remembers where the conversation ends; what is not given is kept when it is the same conversation. */
  const save = (id, head, title) => {
    const same = state()?.id === id ? state() : {};
    store.update({ conversation: { id, head: head ?? same.head, title: title ?? same.title } });
  };
  const forget = () => store.update({ conversation: undefined });

  async function fetchConversation(id) {
    const res = await api.request('GET', `${API_BASE}conversation/${encodeURIComponent(id)}`);
    if (res.status === 404) return null;
    if (res.status >= 300) throw new Error(`Reading the conversation failed (HTTP ${res.status})`);
    return res.data;
  }

  /** The head the server has now; a stale one would end a call at once. */
  async function refresh() {
    const current = state();
    if (!current) return null;
    const data = await fetchConversation(current.id);
    if (!data) { forget(); return null; }
    if (typeof data.current_node === 'string') save(current.id, data.current_node, typeof data.title === 'string' ? data.title : undefined);
    return state();
  }

  return {
    state,
    forget,

    /** Voice events say which conversation a call is in and where it now ends. */
    observe(payload) {
      if (payload?.type === 'startup_telemetry' && typeof payload.conversation_id === 'string') save(payload.conversation_id);
      else if (payload?.type === 'conversation_update' && typeof payload.conversation_id === 'string') save(payload.conversation_id, payload.parent_message_id);
    },

    refresh,

    /** Which conversation to open in the chat view afterwards. */
    async target() {
      const current = await refresh().catch(() => state());
      return current ? { id: current.id, title: current.title || '' } : null;
    },

    /** Sends typed text and streams the reply as `message` events. */
    async send(text) {
      if (typeof text !== 'string' || !text.trim() || text.length > 20_000) throw new Error('Type a message first.');
      if (sending) throw new Error('Wait for the reply to finish.');
      sending = true;
      try {
        const current = await refresh().catch(() => state());
        const message = { id: crypto.randomUUID(), author: { role: 'user' }, create_time: Date.now() / 1000, content: { content_type: 'text', parts: [text.trim()] }, metadata: {} };
        let conversationId = current?.id;
        let head = null;
        let reply = null;
        await api.stream(SEND_URL, {
          body: {
            action: 'next',
            messages: [message],
            ...(current?.id ? { conversation_id: current.id } : {}),
            parent_message_id: current?.head || 'client-created-root',
            model: 'auto',
            timezone_offset_min: new Date().getTimezoneOffset(),
            history_and_training_disabled: false,
            conversation_mode: { kind: 'primary_assistant' },
            supports_buffering: true,
          },
          onEvent: (event) => {
            if (typeof event.conversation_id === 'string') conversationId = event.conversation_id;
            const item = event.message;
            if (!item || item.author?.role !== 'assistant' || !visible(item)) return;
            const said = textOf(item);
            if (!said) return;
            reply = { id: item.id, text: said };
            emit({ kind: 'message', id: item.id, role: 'assistant', text: said, voice: false });
            if (item.status === 'finished_successfully') head = item.id;
          },
        });
        if (conversationId) save(conversationId, head ?? undefined);
        if (!reply) throw new Error('ChatGPT did not answer.');
        log('text-turn', { characters: text.length });
        return reply;
      } finally {
        sending = null;
      }
    },
  };
}

module.exports = { createConversation, textOf };
