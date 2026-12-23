'use strict';

// One ChatGPT conversation shared by typed messages and voice calls, like the
// ChatGPT mobile app: text turns go through the ordinary conversation endpoint,
// a call continues from the conversation's head, and both land in one history.
const crypto = require('crypto');
const { API_BASE, ANDROID_BASE } = require('./api');

const SEND_PATH = '/backend-api/f/conversation';
const SEND_URL = `${ANDROID_BASE}${SEND_PATH}`;
const TEXT_MODEL = 'gpt-5-5-instant';

/** Speech transcripts and typed text both live in `content.parts`. */
function textOf(message) {
  const parts = Array.isArray(message?.content?.parts) ? message.content.parts : [];
  return parts.map((part) => (typeof part === 'string' ? part : typeof part?.text === 'string' ? part.text : '')).join('').trim();
}

function visible(message) {
  return Boolean(message) && ['user', 'assistant'].includes(message.author?.role)
    && (message.recipient ?? 'all') === 'all' && !message.metadata?.is_visually_hidden_from_conversation;
}

function cleanText(value) {
  return String(value || '')
    .replace(/\ue200.*?\ue201/gs, '')
    .replace(/\ue200.*$/s, '')
    .replace(/[\ue200-\ue202]/g, '')
    .trim();
}

/** What was said after `since` (a message id) up to the conversation's head, oldest first. */
function messagesSince(data, since) {
  const said = [];
  let id = data?.current_node;
  for (let hops = 0; id && id !== since && hops < 1000; hops += 1) {
    const node = data.mapping?.[id];
    if (!node) break;
    if (visible(node.message)) {
      const text = cleanText(textOf(node.message));
      if (text) said.push({ role: node.message.author.role, text });
    }
    id = node.parent;
  }
  return said.reverse().slice(-200);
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

    /** Which conversation to open in the chat view afterwards, with what was said after `since`. */
    async target(since = null) {
      const current = await refresh().catch(() => state());
      if (!current) return null;
      const data = await fetchConversation(current.id).catch(() => null);
      return { id: current.id, title: current.title || '', messages: messagesSince(data, since) };
    },

    /** Sends typed text and streams the reply as `message` events. */
    async send(text) {
      if (typeof text !== 'string' || !text.trim() || text.length > 20_000) throw new Error('Type a message first.');
      if (sending) throw new Error('Wait for the reply to finish.');
      sending = true;
      try {
        const current = await refresh().catch(() => state());
        const message = {
          id: crypto.randomUUID(),
          author: { role: 'user' },
          create_time: Date.now() / 1000,
          content: { content_type: 'text', parts: [text.trim()] },
          status: 'finished_successfully',
          recipient: 'all',
          metadata: {},
        };
        let conversationId = current?.id;
        let head = null;
        let reply = null;
        let streamed = '';
        let emitted = '';
        let assistantId = null;
        let currentPath = '';
        let currentOperation = '';
        const publish = (value, id = assistantId) => {
          const said = cleanText(value);
          if (!said || said === emitted) return;
          emitted = said;
          assistantId = typeof id === 'string' && id ? id : assistantId;
          reply = { id: assistantId || 'streaming-assistant', text: said };
          emit({ kind: 'message', id: reply.id, role: 'assistant', text: said, voice: false });
        };
        const applyDelta = (delta) => {
          if (!delta || typeof delta !== 'object') return;
          const operation = delta.o ?? currentOperation;
          const pointer = delta.p ?? currentPath;
          if (typeof delta.p === 'string') currentPath = delta.p;
          if (typeof delta.o === 'string') currentOperation = delta.o;
          const value = delta.v;
          if (pointer === '' && ['add', 'replace'].includes(operation) && value?.message) {
            const item = value.message;
            if (item.author?.role === 'assistant' && visible(item)) {
              assistantId = typeof item.id === 'string' ? item.id : assistantId;
              streamed = textOf(item);
              publish(streamed, assistantId);
            }
            return;
          }
          if (operation === 'append'
            && (pointer === '/message/content/parts/0' || pointer === '/message/content/parts/0/text')
            && typeof value === 'string') {
            streamed += value;
            publish(streamed);
          }
        };
        const sentinelToken = await api.chatRequirements();
        await api.stream(SEND_URL, {
          body: {
            action: 'next',
            messages: [message],
            ...(current?.id ? { conversation_id: current.id } : {}),
            ...(current?.head ? { parent_message_id: current.head } : {}),
            model: TEXT_MODEL,
            timezone_offset_min: new Date().getTimezoneOffset(),
            history_and_training_disabled: false,
            force_use_sse: true,
            supported_encodings: ['v1'],
            supports_buffering: false,
            system_hints: [],
            client_prepare_state: 'failure',
            stream: true,
          },
          android: true,
          targetPath: SEND_PATH,
          timeoutMs: 60_000,
          headers: {
            'X-Sentinel-Payload': JSON.stringify({ token: sentinelToken }),
            'X-OAI-Convo-Session-ID': crypto.randomUUID(),
            'X-OAI-Turn-Trace-ID': crypto.randomUUID(),
          },
          onEvent: (event) => {
            if (typeof event?.conversation_id === 'string') conversationId = event.conversation_id;
            if (event?.type === 'message_stream_complete') return false;
            if (typeof event === 'string') {
              applyDelta({ p: currentPath, o: currentOperation, v: event });
              return undefined;
            }
            const item = event.message;
            if (item?.author?.role === 'assistant' && visible(item)) {
              assistantId = typeof item.id === 'string' ? item.id : assistantId;
              streamed = textOf(item);
              publish(streamed, assistantId);
              if (item.status === 'finished_successfully') head = item.id;
            }
            if (event?.o === 'patch' && Array.isArray(event.v)) event.v.forEach(applyDelta);
            else applyDelta(event);
            return undefined;
          },
        });
        if (conversationId) {
          const data = await fetchConversation(conversationId).catch(() => null);
          head = typeof data?.current_node === 'string' ? data.current_node : head;
          save(conversationId, head ?? undefined, typeof data?.title === 'string' ? data.title : undefined);
        }
        if (reply && reply.id === 'streaming-assistant' && head) reply.id = head;
        if (!reply) throw new Error('ChatGPT did not answer.');
        log('text-turn', { characters: text.length });
        return reply;
      } finally {
        sending = null;
      }
    },
  };
}

module.exports = { createConversation, messagesSince, textOf, cleanText, TEXT_MODEL };
