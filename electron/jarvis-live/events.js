'use strict';

// Reads the `oai-events` datachannel: messages arrive as deltas. Reports the
// tool calls the model makes and ChatGPT's requests for approval.
function createEventReader({ onToolCall, onApproval, onError = () => {}, onPayload = () => {}, onMessage = () => {} }) {
  let message = null;
  let path = '';
  let op = 'add';
  const done = new Set();
  const shown = new Map();

  /** What was said, for the transcript: user and assistant speech, not tool traffic. */
  function report() {
    if (!message || !['user', 'assistant'].includes(message.author?.role)) return;
    if ((message.recipient ?? 'all') !== 'all') return;
    const parts = Array.isArray(message.content?.parts) ? message.content.parts : [];
    const text = parts.map((part) => (typeof part === 'string' ? part : typeof part?.text === 'string' ? part.text : '')).join('').trim();
    if (!text || shown.get(message.id) === text) return;
    shown.set(message.id, text);
    onMessage({ id: message.id, role: message.author.role, text });
  }

  function inspect() {
    if (!message || done.has(message.id)) return;
    const confirm = message.metadata?.jit_plugin_data?.from_server;
    if (confirm?.type === 'confirm_action') {
      done.add(message.id);
      onApproval({ path: confirm.body?.params?.path, args: confirm.body?.params?.args });
      return;
    }
    if (message.author?.role !== 'assistant' || message.recipient !== 'api_tool.call_tool') return;
    let call;
    try { call = JSON.parse(message.content?.text); } catch { return; } // still streaming
    if (typeof call?.path !== 'string') return;
    done.add(message.id);
    onToolCall({ path: call.path, args: call.args || {} });
  }

  function set(target, value, how) {
    const keys = target.split('/').filter(Boolean);
    if (keys.shift() !== 'message' || !message || !keys.length) return;
    if (keys.some((key) => key === '__proto__' || key === 'constructor' || key === 'prototype')) return;
    const last = keys.pop();
    const holder = keys.reduce((node, key) => node?.[key], message);
    if (!holder || typeof holder !== 'object') return;
    holder[last] = how === 'append' && typeof holder[last] === 'string' ? holder[last] + value : value;
  }

  function apply(delta) {
    path = delta.p ?? path;
    op = delta.o ?? op;
    const value = delta.v;
    if (op === 'patch' || (Array.isArray(value) && value[0] && typeof value[0] === 'object' && 'p' in value[0])) {
      const saved = [path, op];
      value.forEach(apply);
      [path, op] = saved;
    } else if (value && typeof value === 'object' && value.message) {
      message = value.message;
    } else {
      set(path, value, op);
    }
    inspect();
    report();
  }

  return (raw) => {
    try {
      const outer = JSON.parse(raw);
      if (outer.type === 'error') return onError(String(outer.error?.message || 'Voice session error'));
      const payload = JSON.parse(outer.data).payload;
      if (payload?.type === 'chat_message_delta') apply(payload.delta);
      else if (payload) onPayload(payload);
    } catch {
      // Not every frame is a message delta.
    }
  };
}

module.exports = { createEventReader };
