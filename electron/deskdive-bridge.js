'use strict';
// Authenticated loopback routes for the DeskDive host, mounted by
// electron/computer-control-main.js under /api/computer-control/deskdive/.
// Same capability model as the cua routes: loopback Host header, launch bearer
// token, and a signed per-session key that yields the caller's identity.
// Resume additionally needs a second token the agent never receives, so an
// agent cannot undo a user's takeover or stop.

const CALL_STATUS = {
  tool_not_allowed: 403,
  desktop_busy: 409,
  session_not_active: 409,
  screen_recording_denied: 503,
  input_control_unavailable: 503,
  desktop_unavailable: 503,
  deskdive_unavailable: 503,
  deskdive_crash_loop: 503,
  deskdive_exited: 502,
  deskdive_call_timeout: 504,
  invalid_arguments: 400,
};
const BINARY_TTL_MS = 30_000;

function createDeskDiveRequestHandler({
  host, resolveBinary, permissionStatus = () => null, launchToken, resumeToken = null,
  requireSessionKey, readJsonBounded, writeJson, timingSafeEqualStrings, hostName, now = Date.now,
}) {
  let cachedBinary = null;
  let cachedAt = 0;
  // resolveDeskDive runs `--version` synchronously; do not do that per request.
  function binaryStatus() {
    if (!cachedBinary || now() - cachedAt > BINARY_TTL_MS) {
      const resolved = resolveBinary();
      cachedBinary = { ok: !!resolved.ok, version: resolved.version || null, verification: resolved.verification || null, problems: resolved.problems || [] };
      cachedAt = now();
    }
    return cachedBinary;
  }

  return async function handleDeskDiveRequest(req, res, pathname) {
    if ((req.headers.host || '').split(':')[0] !== hostName) return writeJson(res, 403, { error: 'forbidden host' });
    if (req.method !== 'POST') return writeJson(res, 405, { error: 'method not allowed' });
    const authHeader = req.headers.authorization || '';
    const presented = authHeader.startsWith('Bearer ') ? authHeader.slice(7) : '';
    if (!timingSafeEqualStrings(presented, launchToken)) return writeJson(res, 401, { error: 'unauthorized' });
    let body;
    try {
      body = await readJsonBounded(req, 64 * 1024);
    } catch (error) {
      return writeJson(res, error.code === 'request_too_large' ? 413 : 400, { error: error.message || 'invalid request body' });
    }
    if (!body || typeof body.sessionKey !== 'string') return writeJson(res, 400, { error: 'sessionKey is required' });
    let identity;
    try {
      identity = requireSessionKey(body.sessionKey);
    } catch (error) {
      return writeJson(res, 401, { error: error.message || 'invalid session key', code: error.code });
    }
    const route = pathname.slice('/api/computer-control/deskdive/'.length);
    try {
      if (route === 'status') {
        return writeJson(res, 200, { binary: binaryStatus(), permissions: permissionStatus(), session: await host.status(identity) });
      }
      if (route === 'call') {
        if (typeof body.tool !== 'string') return writeJson(res, 400, { error: 'tool is required', code: 'invalid_arguments' });
        const args = body.args === undefined ? {} : body.args;
        if (!args || typeof args !== 'object' || Array.isArray(args)) return writeJson(res, 400, { error: 'args must be an object', code: 'invalid_arguments' });
        return writeJson(res, 200, await host.call(identity, body.tool, args));
      }
      if (route === 'stop') return writeJson(res, 200, await host.stop(identity));
      if (route === 'release') return writeJson(res, 200, await host.release(identity));
      if (route === 'resume') {
        if (!resumeToken) return writeJson(res, 503, { error: 'Resuming is not available.', code: 'resume_unavailable' });
        const supplied = String(req.headers['x-cortex-deskdive-resume'] || '');
        if (!timingSafeEqualStrings(supplied, resumeToken)) {
          return writeJson(res, 403, { error: 'Resuming needs the user.', code: 'resume_requires_user_intent' });
        }
        return writeJson(res, 200, await host.resume(identity));
      }
      return writeJson(res, 404, { error: 'not found' });
    } catch (error) {
      const status = CALL_STATUS[error.code] || 500;
      return writeJson(res, status, { error: error.message || String(error), code: error.code || 'deskdive_error', data: error.data });
    }
  };
}

module.exports = { createDeskDiveRequestHandler };
