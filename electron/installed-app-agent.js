'use strict';
// The mini_app_* chat tools run desktop actions here, through the very handler a
// click uses, so its checks and native confirmation dialogs apply unchanged.
// Only the bridge token holder (the Cortex Next server, after it has verified
// the chat turn and shown its approval card) reaches this.

const AGENT_CHANNELS = new Set([
  'installed-apps:install', 'installed-apps:open', 'installed-apps:close-runs', 'installed-apps:check-update',
  'installed-apps:update', 'installed-apps:run-states', 'installed-apps:dev-status', 'installed-apps:dev-diagnostics',
  'installed-apps:dev-start', 'installed-apps:dev-restart', 'installed-apps:dev-stop', 'installed-apps:prepare-runtime',
  'installed-apps:prepare-dependencies', 'installed-apps:artifact-status', 'installed-apps:artifact-build',
  'installed-apps:native-install-status', 'installed-apps:native-install', 'installed-apps:set-grant',
  'installed-apps:uninstall', 'installed-apps:removal-plan', 'installed-apps:delete-app',
]);
const EVENT_CHANNEL = 'mini-apps:agent-event';
const EVENT_TYPES = new Set(['changed', 'removed', 'open-builder', 'approval']);

function failure(message, code, status) {
  return Object.assign(new Error(message), { code, status });
}

function createInstalledAppAgentBridge({ ipcMain, getMainWindow }) {
  const handlers = new Map();
  // A private object: no renderer can send an event that is identical to it.
  const agentEvent = Object.freeze({ cortexAgent: true });

  function notify(input) {
    if (!EVENT_TYPES.has(input?.type)) throw failure('Unknown mini app event.', 'MINI_APP_AGENT_INVALID', 400);
    const main = getMainWindow?.();
    if (!main || main.isDestroyed()) throw failure('The Cortex window is not open.', 'DESKTOP_REQUIRED', 409);
    const text = (value) => (typeof value === 'string' && value.length <= 1024 ? value : null);
    main.webContents.send(EVENT_CHANNEL, {
      type: input.type, path: text(input.path), entry: text(input.entry),
      sessionId: text(input.sessionId), pending: input.pending === true,
    });
    if (input.type === 'open-builder') {
      if (main.isMinimized()) main.restore();
      main.show(); main.focus();
    }
    return { delivered: true };
  }

  return {
    isAgentEvent: (event) => event === agentEvent,
    /** Stands in for ipcMain while the workspace handlers are registered. */
    ipc: {
      handle(channel, handler) {
        handlers.set(channel, handler);
        ipcMain.handle(channel, handler);
      },
    },
    async action(operation, input) {
      if (operation === 'notify') return notify(input);
      const handler = AGENT_CHANNELS.has(operation) ? handlers.get(operation) : null;
      if (!handler) throw failure('That mini app action is not available.', 'MINI_APP_AGENT_UNAVAILABLE', 404);
      try {
        return (await handler(agentEvent, input ?? undefined)) ?? {};
      } catch (error) {
        throw failure(String(error?.message || 'The desktop action failed.').slice(0, 500), error?.code || 'DESKTOP_FAILED', 409);
      }
    },
    clear: () => handlers.clear(),
  };
}

module.exports = { AGENT_CHANNELS, createInstalledAppAgentBridge };
