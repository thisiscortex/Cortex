'use strict';

// Lifecycle: enable once (tunnel + connector), then one call at a time.
const crypto = require('crypto');
const { setTimeout: sleep } = require('timers/promises');
const { createApi } = require('./api');
const { createStore } = require('./store');
const { createConnector } = require('./connector');
const { ensureTunnel, startPolling } = require('./tunnel');
const { createCallGate } = require('./call-gate');
const { createEventReader } = require('./events');
const { validArguments, TOOLS } = require('./mcp');
const { exchangeSdp } = require('./signaling');
const { createConversation } = require('./conversation');
const { createActionLog } = require('./actions');
const { APP_UI_TOOLS } = require('./app-ui');

// A connector keeps the tool list it was created with.
const TOOLS_VERSION = crypto.createHash('sha256').update(JSON.stringify(TOOLS)).digest('hex').slice(0, 12);

// Tools that only move Cortex's own windows: no input is sent, so they also work vision-only.
const OWN_WINDOW_TOOLS = new Set(['hide_hud', 'show_hud', 'bring_hud_to_front', 'move_hud', 'show_cortex', 'cortex_full_screen', 'cortex_exit_full_screen']);
const LEAVES_CALL = new Set(['switch_to_turbo', 'switch_to_normal', 'close_hud']);
const HEARD_WAIT_MS = 1500;
const CORTEX_NAME = /^\s*c\.?o\.?r\.?t\.?e\.?x\.?(\s+(ai|app))?\s*$/i;

function createJarvisLive({ storeFile, api = createApi(), execute, appUi = async () => { throw new Error('Not available.'); }, ownWindows = async () => { throw new Error('Not available.'); }, emit = () => {}, log = () => {}, gate = createCallGate(), closeDelayMs = 2500 }) {
  const store = createStore(storeFile);
  const connector = createConnector({ api, store });
  const conversation = createConversation({ api, store, emit: (event) => emit(event), log });
  let call = null;
  // Whether the HUD that is open now has talked or typed, so closing it has something to show.
  let used = false;
  // Where the conversation stood when this HUD first used it; what follows is its transcript.
  let since = null;
  const actions = createActionLog();
  const markUsed = () => {
    if (!used) { since = conversation.state()?.head ?? null; actions.clear(); }
    used = true;
  };
  let queue = Promise.resolve();
  // Account changes run one at a time.
  /** How long each step of opening a call takes, so a slow one shows in the log. */
  const timed = async (step, work) => {
    const from = Date.now();
    try { return await work(); } finally { log('call-timing', { step, ms: Date.now() - from }); }
  };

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

  /** The window ends the call itself; the delay lets the goodbye be heard first. */
  function closeSoon(current) {
    if (!current || current.closing) return;
    current.closing = true;
    setTimeout(() => { if (call === current) emit({ kind: 'close-requested' }); }, closeDelayMs).unref?.();
  }

  /** Local only; the HUD is told, so its switch follows a change made by voice or chat. */
  function setBlockCortex(blocked) {
    store.update({ blockCortex: blocked === true });
    emit({ kind: 'block-cortex', blocked: blocked === true });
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
    log('tool', { name, args: valid.text === undefined ? valid : { ...valid, text: undefined, characters: valid.text.length } });
    if (name === 'stop_control') { halt(current); return 'Computer control is stopped for this call.'; }
    // Leaving is the user's call: after a failure the voice model tends to hand off on its own.
    if (LEAVES_CALL.has(name) && !await userSpokeSinceFailure(current)) {
      log('tool-refused', { name, reason: 'after-failure' });
      throw new Error('Refused: an action failed and the user has not asked to leave Jarvis Live since. Do not switch or close: tell the user what failed and wait for them.');
    }
    if (name === 'close_hud') {
      closeSoon(current);
      return 'Jarvis is closing. Say goodbye in a few words.';
    }
    if (OWN_WINDOW_TOOLS.has(name)) return ownWindows(name, valid);
    // Sends no input, but takes its turn among the actions so what follows comes after it.
    if (name === 'wait') {
      const seconds = Math.min(30, Math.max(1, valid.seconds));
      const waited = current.chain.then(() => sleep(seconds * 1000, undefined, { signal: current.abort.signal }));
      current.chain = waited.catch(() => {});
      await waited;
      actions.add(name, { seconds });
      return `Waited ${seconds} seconds.`;
    }
    // open_app never launches Cortex; asking for it by name means show it.
    if (name === 'open_app' && CORTEX_NAME.test(valid.name)) return ownWindows('show_cortex');
    // Reading sends no input, so it works vision-only too.
    if (name === 'read_ui' || (name === 'cortex_menu' && !valid.item)) return (await appUi(name, valid, { signal: current.abort.signal })).text;
    // Vision only. ChatGPT runs tools without asking even when the link is at its
    // default, so the refusal has to happen here.
    if (!current.control) {
      log('tool-refused', { name, reason: 'vision-only' });
      emit({ kind: 'approval-needed', name });
      throw new Error('Refused: computer control is off for this call, so nothing was done. Tell the user to turn on "Run without asking" and start again.');
    }
    // Changes what later input may touch, so it needs control like any action.
    if (name === 'cortex_click_block') {
      setBlockCortex(valid.blocked);
      actions.add(name, valid);
      return `Screen clicks and keys on Cortex are now ${valid.blocked ? 'blocked' : 'allowed'}.`;
    }
    // Hands the computer to another agent, so it needs control like any action.
    if (name === 'switch_to_turbo' || name === 'switch_to_normal') {
      await ownWindows(name, valid);
      closeSoon(current);
      return `Switching to ${name === 'switch_to_turbo' ? 'Jarvis Turbo' : 'normal Jarvis'}. Say so in a few words.`;
    }
    // One action at a time: three pollers can deliver commands together.
    const result = current.chain.then(async () => {
      current.abort.signal.throwIfAborted();
      emit({ kind: 'tool', name });
      try {
        const context = { signal: current.abort.signal, frame: current.frame, blockCortex: () => store.read().blockCortex === true };
        const done = APP_UI_TOOLS.has(name) ? await appUi(name, valid, context) : { text: await execute(name, valid, context) };
        actions.add(name, valid, undefined, done.note);
        return done.text;
      } catch (error) {
        actions.add(name, valid, error);
        current.failed = true;
        log('tool-failed', { name, error: error.message });
        if (error.code === 'emergency_stop') halt(current);
        throw error;
      }
    });
    current.chain = result.catch(() => {});
    return result;
  }

  /** The words of a request can be transcribed just after the call they caused. */
  async function userSpokeSinceFailure(current) {
    for (let waited = 0; current.failed && waited < HEARD_WAIT_MS; waited += 100) await sleep(100);
    return !current.failed;
  }

  /** No more input for this call; the voice stays connected. */
  function halt(current) {
    if (current.abort.signal.aborted) return;
    current.abort.abort(new Error('Computer control is stopped for this call: the user stopped it.'));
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
    current.abort.abort(new Error('This Jarvis Live call has ended, so nothing more was done.')); // physical control first
    gate.close();
    await current.poller.stop();
    log('call-stopped', {});
  }

  return {
    status: () => {
      const { enabled, autoApprove, blockCortex } = store.read();
      return { enabled: enabled === true, autoApprove: autoApprove === true, blockCortex: blockCortex === true, inCall: call !== null, account: api.account?.() ?? { signedIn: true } };
    },

    /** Whether screen clicks and keys on Cortex's own windows are refused. Local only. */
    setBlockCortex,

    enable: ({ autoApprove } = {}) => serial(async () => {
      sameAccount();
      store.update({ autoApprove: autoApprove === true });
      // Changing the choice on a connector that is ready is local, so it is immediate;
      // only the first full access of a link has to reach the account.
      const { enabled, connector: made } = store.read();
      if (enabled === true && made?.link && made.tools === TOOLS_VERSION && (autoApprove !== true || made.autoApproved)) return;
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

    /**
     * An update that changes the tools means a new connector, which ChatGPT takes a
     * while to set up: do it at launch, not while the user waits for a call.
     */
    prepare: () => serial(async () => {
      const { enabled, autoApprove, connector: made } = store.read();
      if (enabled !== true || !made || made.tools === TOOLS_VERSION) return;
      sameAccount();
      if (store.read().enabled !== true) return;
      const tunnel = await ensureTunnel({ api, store });
      await connector.ensure(tunnel.id, { whileServing: serving(tunnel), tools: TOOLS_VERSION, autoApprove: autoApprove === true });
    }),

    startCall: () => serial(async () => {
      await stopCall();
      sameAccount();
      if (store.read().enabled !== true) throw new Error('Jarvis Live is not enabled.');
      const tunnel = await timed('tunnel', () => ensureTunnel({ api, store }));
      const autoApprove = store.read().autoApprove === true;
      const { link } = await timed('connector', () => connector.ensure(tunnel.id, { whileServing: serving(tunnel), tools: TOOLS_VERSION, autoApprove }));
      gate.open(link);
      // Continue the shared conversation; a stale head would end the call straight away.
      await timed('conversation', () => conversation.refresh().catch(() => {}));
      const reader = createEventReader({
        onPayload: (payload) => {
          conversation.observe(payload);
          // ChatGPT has its own way to hang up, which it prefers over close_hud when asked to close.
          if (payload?.type === 'tool_update' && payload.update_type === 'hangup' && !call?.failed) closeSoon(call);
        },
        onMessage: (message) => {
          if (message.role === 'user' && call) call.failed = false;
          emit({ kind: 'message', ...message, voice: true });
        },
        onToolCall: (request) => gate.announce(request),
        onApproval: (request) => emit({ kind: 'approval-needed', name: String(request.path || '').split('/').pop() }),
        onError: (message) => emit({ kind: 'error', message }),
      });
      const poller = startPolling({ api, tunnel, callTool, onControl: (ok) => emit({ kind: ok ? 'control-restored' : 'control-lost' }) });
      call = { failed: false, control: autoApprove, reader, poller, abort: new AbortController(), chain: Promise.resolve(), frame: null, source: 0 };
      markUsed();
      log('call-started', {});
    }),

    signal: ({ offer, locale }) => {
      if (!call) throw new Error('No active call.');
      return timed('signal', () => exchangeSdp({ api, offer, locale, conversation: conversation.state() }));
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
      if (!used) await conversation.refresh().catch(() => {});
      markUsed();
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
    conversation: async () => {
      if (!used) return null;
      used = false;
      const done = actions.list();
      const target = await conversation.target(since);
      return target && { ...target, actions: done };
    },

    stopCall,
  };
}

module.exports = { createJarvisLive };
