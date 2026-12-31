'use strict';

const { randomUUID } = require('crypto');

// IPC contract (`jarvis-live:*`). One renderer owns a call; losing it ends it.
function registerJarvisLiveIpc({ ipcMain, createService, isTrustedSender, videoSize, stopShortcut, ready = () => {}, announceCall = () => {}, onLine = () => {}, permissions = () => ({ accessibility: true, screen: true }) }) {
  let owner = null;
  let release = null;
  // Typed messages need a listener too, but no call: the window that last asked.
  let listener = null;
  const service = createService((event) => {
    // Spoken lines also go to the chat that opened Jarvis; typed ones are reported by `send`.
    if (event.kind === 'message' && event.voice) onLine({ id: event.id, role: event.role, text: event.text });
    const target = owner || listener;
    if (target && !target.isDestroyed()) target.send('jarvis-live:event', event);
  });

  function disown() {
    if (owner) stopShortcut.unregister();
    release?.();
    release = null;
    owner = null;
  }
  const end = () => { disown(); return service.stopCall(); };
  /** A stop the renderer did not ask for: it must be told to close its media. */
  const stop = (reason) => {
    const window = owner;
    if (!window) return Promise.resolve();
    const done = end();
    if (!window.isDestroyed()) window.send('jarvis-live:event', { kind: 'stopped', reason });
    return done;
  };

  function own(sender) {
    disown();
    owner = sender;
    const gone = () => { void end(); };
    const navigated = (details) => { if (details.isMainFrame && !details.isSameDocument) gone(); };
    sender.once('destroyed', gone);
    sender.once('render-process-gone', gone);
    sender.on('did-start-navigation', navigated);
    release = () => {
      sender.removeListener('destroyed', gone);
      sender.removeListener('render-process-gone', gone);
      sender.removeListener('did-start-navigation', navigated);
    };
  }

  const handle = (channel, work) => ipcMain.handle(`jarvis-live:${channel}`, async (event, payload) => {
    if (!isTrustedSender(event)) return { ok: false, error: 'Not allowed.' };
    listener = event.sender;
    try {
      return { ok: true, value: await work(event.sender, payload || {}) };
    } catch (error) {
      return { ok: false, error: error.message };
    }
  });
  const owned = (work) => (sender, payload) => {
    if (sender !== owner) throw new Error('This window does not own the call.');
    return work(payload);
  };

  handle('status', () => service.status());
  handle('enable', async (_sender, payload) => {
    ready();
    await service.enable({ autoApprove: payload.autoApprove === true });
    return { enabled: true };
  });
  handle('block-cortex', async (_sender, payload) => {
    await service.setBlockCortex(payload.blocked === true);
    return { blockCortex: payload.blocked === true };
  });
  handle('disable', () => { disown(); return service.disable(); });
  handle('start', async (sender) => {
    if (owner && owner !== sender) throw new Error('A call is already active in another window.');
    own(sender);
    try {
      // Without a working Stop there is no call.
      if (!stopShortcut.register(() => { void stop('shortcut'); })) throw new Error('The stop shortcut is taken by another app.');
      // Only one voice listens: chat calls end before this one takes the microphone, and
      // again once it is up, for one that was starting meanwhile.
      announceCall();
      await service.startCall();
      announceCall();
      return videoSize();
    } catch (error) {
      disown();
      throw error;
    }
  });
  handle('frame', owned((payload) => service.frame(payload)));
  handle('permissions', () => permissions());
  handle('source', owned((payload) => service.selectSource(payload.index)));
  handle('signal', owned((payload) => service.signal(payload)));
  handle('datachannel', owned((payload) => service.event(payload.data)));
  handle('stop', owned(() => end()));
  handle('send', async (_sender, payload) => {
    const typed = typeof payload.text === 'string' ? payload.text.trim() : '';
    if (typed && !owner) onLine({ id: randomUUID(), role: 'user', text: typed });
    const reply = await service.sendText(payload.text);
    // The finished reply only: a streaming one may not have its own id yet.
    onLine({ id: randomUUID(), role: 'assistant', text: reply.text });
    return reply;
  });
  handle('conversation', () => service.conversation());

  void service.recover()
    .then(() => service.prepare())
    .catch((error) => console.error('[jarvis-live] startup preparation failed:', error.message));
  return { dispose: end, stop, setBlockCortex: (blocked) => service.setBlockCortex(blocked), blocksCortex: () => service.status().blockCortex, conversation: () => service.conversation(), source: () => service.source?.() ?? 0, ownsFrame: (frame) => Boolean(owner && frame && owner.mainFrame
    && frame.processId === owner.mainFrame.processId && frame.routingId === owner.mainFrame.routingId) };
}

module.exports = { registerJarvisLiveIpc };
