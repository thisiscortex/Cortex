'use strict';

// Lifecycle: enable once (tunnel + connector), then one call at a time.
const crypto = require('crypto');
const { createApi } = require('./api');
const { createStore } = require('./store');
const { createConnector } = require('./connector');
const { ensureTunnel, startPolling } = require('./tunnel');
const { createCallGate } = require('./call-gate');
const { createEventReader } = require('./events');
const { validArguments, TOOLS } = require('./mcp');
const { exchangeSdp } = require('./signaling');
const { createConversation } = require('./conversation');

// A connector keeps the tool list it was created with.
const TOOLS_VERSION = crypto.createHash('sha256').update(JSON.stringify(TOOLS)).digest('hex').slice(0, 12);

// Tools that only move Cortex's own windows: no input is sent, so they also work vision-only.
const OWN_WINDOW_TOOLS = new Set(['hide_hud', 'show_hud', 'bring_hud_to_front', 'show_cortex']);
const CORTEX_NAME = /^\s*c\.?o\.?r\.?t\.?e\.?x\.?(\s+(ai|app))?\s*$/i;

function createJarvisLive({ storeFile, api = createApi(), execute, ownWindows = async () => { throw new Error('Not available.'); }, emit = () => {}, log = () => {}, gate = createCallGate() }) {
  const store = createStore(storeFile);
  const connector = createConnector({ api, store });
  const conversation = createConversation({ api, store, emit: (event) => emit(event), log });
  let call = null;
  // Whether the HUD that is open now has talked or typed, so closing it has something to show.
  let used = false;
  let queue = Promise.resolve();
  // Account changes run one at a time.
  const serial = (work) => {
    const next = queue.then(work, work);
    queue = next.catch(() => {});
    return next;
  };

  function sameAccount() {
    const accountId = api.accountId();
    // Ids from another account cannot be used or deleted with this token.
    if (store.read().accountId !== accountId) store.update({ accountId, tunnel: undefined, connector: undefined, enabled: false, autoApprove: false, conversation: undefined });
  }

  async function callTool(name, args) {
    const current = call;
    const valid = validArguments(name, args);
    const allowed = Boolean(current && valid) && await gate.authorize(name, valid);
    // The call may have been stopped while waiting.
    if (!allowed || call !== current) {
      log('tool-refused', { name });
      throw new Error('Refused: this request did not come from the active Cortex voice call.');
    }
    log('tool', { name, args: name === 'type_text' ? { characters: valid.text.length } : valid });
    if (name === 'stop_control') { halt(current); return 'Computer control is stopped for this call.'; }
    if (OWN_WINDOW_TOOLS.has(name)) return ownWindows(name);
    // open_app never launches Cortex; asking for it by name means show it.
    if (name === 'open_app' && CORTEX_NAME.test(valid.name)) return ownWindows('show_cortex');
    // Vision only. ChatGPT runs tools without asking even when the link is at its
    // default, so the refusal has to happen here.
    if (!current.control) {
      log('tool-refused', { name, reason: 'vision-only' });
      emit({ kind: 'approval-needed', name });
      throw new Error('Refused: computer control is off for this call, so nothing was done. Tell the user to turn on "Run without asking" and start again.');
    }
    // One action at a time: three pollers can deliver commands together.
    const result = current.chain.then(async () => {
      if (current.abort.signal.aborted) throw new Error('Computer control is stopped.');
      emit({ kind: 'tool', name });
      try {
        return await execute(name, valid, { signal: current.abort.signal, frame: current.frame });
      } catch (error) {
        log('tool-failed', { name, error: error.message });
        if (error.code === 'emergency_stop') halt(current);
        throw error;
      }
    });
    current.chain = result.catch(() => {});
    return result;
  }

  /** No more input for this call; the voice stays connected. */
  function halt(current) {
    if (current.abort.signal.aborted) return;
    current.abort.abort(new Error('Computer control is stopped.'));
    log('control-stopped', {});
    emit({ kind: 'control-stopped' });
  }

  /** Answer the tunnel while ChatGPT inspects a connector; outside a call every tool is refused. */
  const serving = (tunnel) => async (work) => {
    const poller = startPolling({ api, tunnel, callTool });
    try { return await work(); } finally { await poller.stop(); }
  };

  async function stopCall() {
    const current = call;
    if (!current) return;
    call = null;
    current.abort.abort(new Error('Computer control is stopped.')); // physical control first
    gate.close();
    await current.poller.stop();
    log('call-stopped', {});
  }

  return {
    status: () => {
      const { enabled, autoApprove } = store.read();
      return { enabled: enabled === true, autoApprove: autoApprove === true, inCall: call !== null, account: api.account?.() ?? { signedIn: true } };
    },

    enable: ({ autoApprove } = {}) => serial(async () => {
      sameAccount();
      store.update({ autoApprove: autoApprove === true });
      const tunnel = await ensureTunnel({ api, store });
      await connector.ensure(tunnel.id, { whileServing: serving(tunnel), tools: TOOLS_VERSION, autoApprove: autoApprove === true });
      store.update({ enabled: true });
    }),

    disable: () => serial(async () => {
      await stopCall();
      store.update({ enabled: false });
      sameAccount();
      await connector.remove();
    }),

    recover: () => serial(async () => {
      if (!store.read().connector) return;
      sameAccount();
      await connector.recover();
    }),

    startCall: () => serial(async () => {
      await stopCall();
      sameAccount();
      if (store.read().enabled !== true) throw new Error('Jarvis Live is not enabled.');
      const tunnel = await ensureTunnel({ api, store });
      const autoApprove = store.read().autoApprove === true;
      const { link } = await connector.ensure(tunnel.id, { whileServing: serving(tunnel), tools: TOOLS_VERSION, autoApprove });
      gate.open(link);
      // Continue the shared conversation; a stale head would end the call straight away.
      await conversation.refresh().catch(() => {});
      const reader = createEventReader({
        onPayload: (payload) => conversation.observe(payload),
        onMessage: (message) => emit({ kind: 'message', ...message, voice: true }),
        onToolCall: (request) => gate.announce(request),
        onApproval: (request) => emit({ kind: 'approval-needed', name: String(request.path || '').split('/').pop() }),
        onError: (message) => emit({ kind: 'error', message }),
      });
      const poller = startPolling({ api, tunnel, callTool, onControl: (ok) => emit({ kind: ok ? 'control-restored' : 'control-lost' }) });
      call = { control: autoApprove, reader, poller, abort: new AbortController(), chain: Promise.resolve(), frame: null, source: 0 };
      used = true;
      log('call-started', {});
    }),

    signal: ({ offer, locale }) => {
      if (!call) throw new Error('No active call.');
      return exchangeSdp({ api, offer, locale, conversation: conversation.state() });
    },

    /** Size of the video actually sent, which tool coordinates refer to. */
    frame: ({ width, height } = {}) => {
      if (call && Number.isInteger(width) && Number.isInteger(height) && width > 0 && height > 0) call.frame = { width, height };
    },

    /** The display the window is about to capture, one of those the video is made of. */
    selectSource: (index) => { if (call && Number.isInteger(index) && index >= 0) call.source = index; },
    source: () => call?.source ?? 0,

    event: (raw) => {
      if (call && typeof raw === 'string' && raw.length < 1_000_000) call.reader(raw);
    },

    /** Typed message: an ordinary ChatGPT turn. Serve the connector so tool attempts fail fast instead of hanging. */
    sendText: (text) => serial(async () => {
      if (call) throw new Error('End the call to type a message.');
      sameAccount();
      used = true;
      if (store.read().enabled !== true) return conversation.send(text);
      const tunnel = await ensureTunnel({ api, store });
      await connector.ensure(tunnel.id, {
        whileServing: serving(tunnel), tools: TOOLS_VERSION, autoApprove: store.read().autoApprove === true,
      });
      return serving(tunnel)(() => conversation.send(text));
    }),

    /**
     * The conversation to open in the chat view as the HUD closes: none when
     * that HUD never started a session (setup or permission card).
     */
    conversation: () => {
      const target = used ? conversation.target() : null;
      used = false;
      return target;
    },

    stopCall,
  };
}

module.exports = { createJarvisLive };
