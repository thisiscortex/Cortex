import fs from 'fs';
import http from 'http';
import type { AppPermission } from '../manifest';
import type { AppModelDeclaration } from '../manifest-models';
import {
  HOST_METHODS,
  HostCallError,
  isHostMethod,
  type HostCallContext,
  type HostHandlers,
  type HostMethodName,
} from './capabilities';
import {
  HOST_TOKEN_HEADER,
  hostBridgeEnv,
  mintHostGrant,
  revokeHostGrant,
  socketDirectoryFor,
  tokenMatches,
  type HostGrant,
} from './auth';
import { appSettingsHandlers } from './settings';
import { appEventHandlers } from './events';
import { createAppAgUiTransport } from '../ag-ui/transport';
import type { AppAgUiRunner } from '../ag-ui/contract';
import { appApprovalHandlers } from './approvals';
import { appModelHandlers } from './models';
import { appSessionHandlers } from './session';
import { appErrorHandlers } from './errors';
import { appGmailAutoReplyHandlers } from './gmail-auto-reply';

/**
 * The host bridge: the one door an installed app has back into Cortex.
 *
 * One server per running app, bound to that app's own socket, holding that
 * app's own token and permission set. There is no shared endpoint and no way
 * to address another app: `context.appId` comes from the grant this server was
 * started with, never from the request.
 *
 * Order of checks is deliberate — transport, then token, then permission, then
 * binding. An app that overreaches always learns that it overreached, and never
 * learns from the error which host functions happen to be wired up.
 */

const CALL_PATH = '/v1/call';
const ABSOLUTE_MAX_BODY_BYTES = 2 * 1024 * 1024;

export interface HostBridgeOptions {
  appId: string;
  permissions: readonly AppPermission[];
  /** Subsystem bindings. Merged over the built-in `settings.*` handlers. */
  handlers?: HostHandlers;
  /** Test/runtime injection for the isolated provider-backed AG-UI transport. */
  agUi?: AppAgUiRunner;
  /** API 1.9 model declarations. They are the per-app host-call allowlist. */
  models?: readonly AppModelDeclaration[];
}

export interface HostBridge {
  grant: HostGrant;
  /** Environment to hand the spawned app. */
  env: Record<string, string>;
  close(): Promise<void>;
}

interface CallOutcome {
  status: number;
  body: Record<string, unknown>;
}

function failure(code: string, message: string, status: number): CallOutcome {
  return { status, body: { ok: false, error: { code, message } } };
}

async function readBody(request: http.IncomingMessage, limit: number): Promise<string> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of request) {
    const buffer = chunk as Buffer;
    size += buffer.length;
    if (size > limit) throw new HostCallError('The request body is too large.', 'body_too_large', 413);
    chunks.push(buffer);
  }
  return Buffer.concat(chunks).toString('utf8');
}

/**
 * Resolve one call. Split out from the HTTP plumbing so the gate can be tested
 * directly, and so the ordering above is readable in one place.
 */
export async function resolveHostCall(
  raw: string,
  grant: HostGrant,
  handlers: HostHandlers,
  signal?: AbortSignal,
): Promise<CallOutcome> {
  let payload: unknown;
  try {
    payload = JSON.parse(raw || '{}');
  } catch {
    return failure('invalid_json', 'The request body is not valid JSON.', 400);
  }
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
    return failure('invalid_request', 'The request body must be an object.', 400);
  }

  const { method, params } = payload as { method?: unknown; params?: unknown };
  if (!isHostMethod(method)) {
    return failure('unknown_method', 'That host method does not exist.', 404);
  }

  const spec = HOST_METHODS[method as HostMethodName];
  if (!grant.permissions.includes(spec.permission)) {
    return failure(
      'permission_denied',
      `This app did not declare the "${spec.permission}" permission.`,
      403,
    );
  }

  if (params !== undefined && (typeof params !== 'object' || params === null || Array.isArray(params))) {
    return failure('invalid_request', 'The params must be an object.', 400);
  }
  const callParams = (params ?? {}) as Record<string, unknown>;
  if (Buffer.byteLength(JSON.stringify(callParams), 'utf8') > spec.maxBodyBytes) {
    return failure('body_too_large', 'The params exceed this method\'s limit.', 413);
  }

  const handler = handlers[method as HostMethodName];
  if (!handler) {
    return failure(
      'host_function_unavailable',
      `The host function "${method}" is not wired up in this build.`,
      501,
    );
  }

  const context: HostCallContext = { appId: grant.appId, permissions: grant.permissions, ...(signal ? { signal } : {}) };
  try {
    return { status: 200, body: { ok: true, result: await handler(callParams, context) } };
  } catch (error) {
    if (error instanceof HostCallError) return failure(error.code, error.message, error.status);
    // Never surface a raw handler error: it is written by host code and may
    // name paths, keys or internals the app has no business learning.
    return failure('host_error', 'The host could not complete that call.', 500);
  }
}

export async function startHostBridge(options: HostBridgeOptions): Promise<HostBridge> {
  const grant = mintHostGrant(options.appId, options.permissions);
  const agUi = createAppAgUiTransport(grant, options.agUi);
  const shutdown = new AbortController();
  const handlers: HostHandlers = {
    ...appSettingsHandlers(),
    ...appEventHandlers(),
    ...agUi.handlers,
    ...appApprovalHandlers(shutdown.signal),
    ...appModelHandlers(options.appId, options.models ?? []),
    ...appSessionHandlers(),
    ...appErrorHandlers(),
    ...appGmailAutoReplyHandlers(),
    ...(options.handlers ?? {}),
  };

  const server = http.createServer((request, response) => {
    if (request.url === '/v1/ag-ui' || request.url === '/v1/ag-ui/provider') {
      void agUi.handle(request, response);
      return;
    }
    void (async () => {
      const send = (outcome: CallOutcome): void => {
        const body = JSON.stringify(outcome.body);
        response.writeHead(outcome.status, {
          'content-type': 'application/json',
          'cache-control': 'no-store',
          'content-length': Buffer.byteLength(body),
        });
        response.end(body);
      };

      if (request.method !== 'POST') return send(failure('method_not_allowed', 'Use POST.', 405));
      if ((request.url || '').split('?')[0] !== CALL_PATH) {
        return send(failure('not_found', 'Unknown endpoint.', 404));
      }

      const supplied = request.headers[HOST_TOKEN_HEADER];
      if (typeof supplied !== 'string' || !tokenMatches(grant.token, supplied)) {
        return send(failure('unauthorized', 'A valid host token is required.', 401));
      }

      let raw: string;
      try {
        raw = await readBody(request, ABSOLUTE_MAX_BODY_BYTES);
      } catch (error) {
        if (error instanceof HostCallError) return send(failure(error.code, error.message, error.status));
        return send(failure('unreadable_request', 'The request could not be read.', 400));
      }

      const caller = new AbortController();
      const disconnected = () => caller.abort();
      request.socket.once('close', disconnected);
      request.once('aborted', disconnected);
      response.on('close', () => { if (!response.writableEnded) caller.abort(); });
      const outcome = await resolveHostCall(raw, grant, handlers, caller.signal);
      request.socket.removeListener('close', disconnected);
      request.removeListener('aborted', disconnected);
      if (!response.destroyed) send(outcome);
    })();
  });

  const endpoint = grant.endpoint;
  if (process.platform !== 'win32') {
    fs.mkdirSync(socketDirectoryFor(options.appId), { recursive: true, mode: 0o700 });
    // A socket left behind by a crashed run would block the bind.
    try { fs.unlinkSync(endpoint); } catch { /* nothing to clear */ }
  }

  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(endpoint, () => {
      server.removeListener('error', reject);
      resolve();
    });
  });

  // Owner-only. On Unix this is what actually keeps other local users out; the
  // token guards against everything that can still reach the socket.
  if (process.platform !== 'win32') {
    try { fs.chmodSync(endpoint, 0o600); } catch { /* best effort on exotic filesystems */ }
  }

  return {
    grant,
    env: hostBridgeEnv(grant),
    async close(): Promise<void> {
      shutdown.abort();
      agUi.close();
      revokeHostGrant(options.appId);
      await new Promise<void>((resolve) => {
        server.close(() => resolve());
        server.closeAllConnections();
      });
      if (process.platform !== 'win32') {
        try { fs.unlinkSync(endpoint); } catch { /* already gone */ }
      }
    },
  };
}
