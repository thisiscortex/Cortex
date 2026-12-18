'use strict';
// Renderer-initiated DeskDive controls. These are the only way a paused or
// stopped DeskDive session is resumed: IPC from a trusted Cortex renderer is
// user intent, while the agent only ever reaches the loopback HTTP bridge
// (whose `resume` route stays closed without a token the agent never holds).

const FIELD = /^[A-Za-z0-9._:-]{1,256}$/;

function identityFrom(value) {
  if (!value || typeof value !== 'object') return null;
  const { provider, sessionId } = value;
  if (typeof provider !== 'string' || typeof sessionId !== 'string' || !FIELD.test(provider) || !FIELD.test(sessionId)) return null;
  return { provider, sessionId };
}

function registerDeskDiveIpc({
  ipcMain, host, isTrustedSender, resolveBinary = () => ({ ok: false, problems: [] }),
  permissionStatus = () => undefined, runDoctor = async () => null, openInputMonitoring = async () => false,
}) {
  const trusted = (event) => {
    if (!isTrustedSender(event)) throw new Error('DeskDive controls are only available to the Cortex renderer.');
  };
  // Machine-level readiness for the setup panel: no session identity, nothing started.
  ipcMain.handle('deskdive:setup', async (event) => {
    trusted(event);
    const binary = resolveBinary();
    return {
      binary: { ok: !!binary.ok, version: binary.version || null, problems: binary.problems || [] },
      // Cortex's own grants: DeskDive runs as its child, so these are the ones that count.
      permissions: permissionStatus() || null,
      doctor: binary.ok ? await runDoctor() : null,
    };
  });
  // Closed action: no argument, so the renderer cannot choose what to open.
  ipcMain.handle('deskdive:reveal-input-monitoring', async (event) => {
    trusted(event);
    return !!(await openInputMonitoring());
  });
  const guarded = (action) => async (event, value) => {
    trusted(event);
    const identity = identityFrom(value);
    if (!identity) throw new Error('A provider and sessionId are required.');
    return action(identity);
  };
  ipcMain.handle('deskdive:status', guarded((identity) => host.status(identity)));
  ipcMain.handle('deskdive:stop', guarded((identity) => host.stop(identity)));
  ipcMain.handle('deskdive:resume', guarded((identity) => host.resume(identity)));
  return () => { for (const channel of ['status', 'stop', 'resume', 'setup', 'reveal-input-monitoring']) ipcMain.removeHandler(`deskdive:${channel}`); };
}

module.exports = { registerDeskDiveIpc, identityFrom };
