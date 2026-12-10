// Shared by the Cortex MCP children that run inside a Codex session process.
// Plain ESM: these servers are spawned outside the Next bundle.
//
// A leased child holds one scoped lease for the life of its process instead of
// per-turn credentials. Per call it sends that lease with the calling thread
// and provider turn Codex puts in `tools/call` `_meta`, and the host answers
// with the running Cortex turn and this child's own per-turn credentials
// (lib/codex-session-leases.ts, app/api/codex-lease/resolve). A Claude CLI's
// `_meta` names no turn: its lease alone resolves, and the host decides.

const LEASE_PATTERN = /^[a-f0-9]{64}$/;
const ID_PATTERN = /^[A-Za-z0-9._:-]{1,512}$/;
const RESOLVE_TIMEOUT_MS = 10_000;

export function readCodexLease(value) {
  const lease = String(value || '').trim();
  return LEASE_PATTERN.test(lease) ? lease : null;
}

/** `{threadId, providerTurnId}` from a Codex `tools/call` `_meta`, or null. */
export function codexCallTurn(meta) {
  if (!meta || typeof meta !== 'object') return null;
  const threadId = typeof meta.threadId === 'string' ? meta.threadId : '';
  const turnMetadata = meta['x-codex-turn-metadata'];
  const providerTurnId = typeof turnMetadata?.turn_id === 'string' ? turnMetadata.turn_id : '';
  return ID_PATTERN.test(threadId) && ID_PATTERN.test(providerTurnId) ? { threadId, providerTurnId } : null;
}

/**
 * `{turnId, credentials}` for this call, or throws a model-facing error when
 * the host refuses it (no running turn, a stale turn, another thread, a Codex
 * call with no turn in its `_meta`, a released lease).
 */
export async function resolveCodexLease(origin, lease, meta) {
  const turn = codexCallTurn(meta);
  let response;
  try {
    response = await fetch(`${origin}/api/codex-lease/resolve`, {
      method: 'POST',
      // The lease is meaningful only to the fixed loopback host.
      redirect: 'error',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ lease, ...(turn ?? {}) }),
      signal: AbortSignal.timeout(RESOLVE_TIMEOUT_MS),
    });
  } catch {
    throw new Error('Cortex is unavailable.');
  }
  const body = await response.json().catch(() => null);
  if (!response.ok || typeof body?.turnId !== 'string' || !body.credentials || typeof body.credentials !== 'object') {
    throw new Error(typeof body?.error === 'string' ? body.error : 'This tool needs an active Cortex turn.');
  }
  return { turnId: body.turnId, credentials: body.credentials };
}
