import type { AppPermission } from '../manifest';

/**
 * The host function table: what an app may ask Cortex to do, and what
 * permission each call costs.
 *
 * This table IS the security boundary. A method that is not listed here cannot
 * be reached, and a method's permission cannot be changed by anything a
 * manifest or an app says at runtime — the token is minted from the manifest's
 * declared permissions and checked against this table on every call.
 */

export interface HostMethodSpec {
  /** Permission the caller must hold. */
  permission: AppPermission;
  /** Bytes accepted for this method's params. Kept small by default. */
  maxBodyBytes: number;
}

export const HOST_METHODS = {
  'settings.get': { permission: 'settings:read', maxBodyBytes: 4 * 1024 },
  'settings.list': { permission: 'settings:read', maxBodyBytes: 1024 },
  'settings.set': { permission: 'settings:write', maxBodyBytes: 64 * 1024 },
  'llm.complete': { permission: 'llm:invoke', maxBodyBytes: 1024 * 1024 },
  'session.startTurn': { permission: 'session:write', maxBodyBytes: 256 * 1024 },
  'approvals.request': { permission: 'approvals:request', maxBodyBytes: 16 * 1024 },
  'notify': { permission: 'notify', maxBodyBytes: 16 * 1024 },
  'events.next': { permission: 'events:read', maxBodyBytes: 4 * 1024 },
  'models.ensure': { permission: 'models:ensure', maxBodyBytes: 4 * 1024 },
  'models.status': { permission: 'models:ensure', maxBodyBytes: 4 * 1024 },
  'ollama.lease': { permission: 'models:ollama', maxBodyBytes: 1024 },
  'ollama.release': { permission: 'models:ollama', maxBodyBytes: 1024 },
  'browser.background': { permission: 'browser:background', maxBodyBytes: 32 * 1024 },
  'browser.backgroundClick': { permission: 'browser:interact', maxBodyBytes: 32 * 1024 },
  // API 1.11: args for the app's own packaged page script (see site-bridge.ts).
  'browser.siteBridge': { permission: 'browser:site-bridge', maxBodyBytes: 64 * 1024 },
  // API 1.12: heartbeat for an app's long-running program (see session.ts).
  'program.status': { permission: 'program:status', maxBodyBytes: 32 * 1024 },
  // API 1.19: content-free app defect codes; the host owns identity and egress.
  'errors.report': { permission: 'errors:report', maxBodyBytes: 4 * 1024 },
  // API 1.23: the first-party Gmail Auto-Reply add-on (see gmail-auto-reply.ts).
  // Rules are up to 20 x 26,000 characters, so control accepts a large body.
  'gmailAutoReply.status': { permission: 'gmail:auto-reply', maxBodyBytes: 1024 },
  'gmailAutoReply.control': { permission: 'gmail:auto-reply', maxBodyBytes: 1536 * 1024 },
  'gmailAutoReply.threads': { permission: 'gmail:auto-reply', maxBodyBytes: 1024 },
} as const satisfies Record<string, HostMethodSpec>;

export type HostMethodName = keyof typeof HOST_METHODS;

export function isHostMethod(value: unknown): value is HostMethodName {
  return typeof value === 'string' && Object.prototype.hasOwnProperty.call(HOST_METHODS, value);
}

/** Context every handler receives. `appId` is set by the bridge, never by the caller. */
export interface HostCallContext {
  appId: string;
  permissions: readonly AppPermission[];
  /** Aborted when this caller disconnects; never supplied by the app. */
  signal?: AbortSignal;
}

export type HostHandler = (
  params: Record<string, unknown>,
  context: HostCallContext,
) => Promise<unknown> | unknown;

/**
 * Subsystem bindings supplied by whoever starts the bridge.
 *
 * Deliberately injected rather than imported: the transport and the gate are
 * generic infrastructure, while `llm.complete` and `session.startTurn` reach
 * into provider runners and session state that only make sense once a real app
 * needs them. Injecting keeps this module testable without booting Cortex, and
 * keeps the engine free to hand different apps different bindings.
 *
 * An unbound method answers `host_function_unavailable` — AFTER the permission
 * check, so an app that overreaches always learns it overreached rather than
 * learning what is wired up.
 */
export type HostHandlers = Partial<Record<HostMethodName, HostHandler>>;

export class HostCallError extends Error {
  constructor(
    message: string,
    readonly code: string,
    readonly status: number,
  ) {
    super(message);
    this.name = 'HostCallError';
  }
}
