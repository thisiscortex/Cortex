import { NextResponse } from 'next/server';
import { withBrowserUseDiagnostics } from '@/lib/self-debug/browser-use';
import { createHash } from 'crypto';
import { approvalTurnSessionId, requestMandatoryApproval } from '@/lib/approval-registry';
import { isDeniedUploadPath } from '@/lib/internal-browser-upload-policy';
import { injectionScriptBodyProblem, injectionUrlPatternProblem } from '@/lib/internal-browser-injection-policy';
import { bridgeApprovalSummary, normalizeBridgeConfig, type BrowserBridgeTarget } from '../../../electron/internal-browser-bridge-policy';
import { liveTurnIdentity } from '@/lib/live-turn-broker';
import { slugToCwd } from '@/lib/sessions';
import { UPLOADS_DIR } from '@/lib/paths';
import path from 'path';
import { finiteInternalBrowserActionNumber, internalBrowserActionDefinition } from '@/lib/internal-browser-actions';
import { isDelegatedChildSession } from '@/lib/session-delegation/children';
import { internalBrowserCapabilitySessionId, internalBrowserCapabilityWorkspaceOwner, validateInternalBrowserCapability } from '@/lib/internal-browser-capability';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

type BrowserActionTarget =
  | { mode: 'point'; point: { x: number; y: number } }
  | { mode: 'ref'; ref: string }
  | { mode: 'selector'; selector: string; matchIndex: number };

export async function GET(req: Request) {
  try {
    const capability = assertBrowserCapability(req);
    // The Claude sign-in code is a credential for the app's own login card;
    // provider/agent callers never get to ask for it.
    if (capability && new URL(req.url).searchParams.has('claudeAuthCode')) {
      throw new BrowserRouteError('This browser snapshot option is not exposed to agent callers', 403);
    }
    const workspaceOwner = browserWorkspaceOwner(
      capability || req.headers.get('x-cortex-workspace-owner'),
    );
    const proxied = await proxyToElectronBrowser(
      req,
      undefined,
      workspaceOwner ? { 'x-cortex-workspace-owner': workspaceOwner } : undefined,
    );
    if (!proxied) {
      throw new BrowserRouteError('Cortex Browser requires the Cortex desktop app.', 503);
    }
    return proxied;
  } catch (e: any) {
    const message = e.message || 'Internal browser failed';
    return NextResponse.json(
      { error: message, message },
      { status: browserErrorStatus(e) },
    );
  }
}

export async function POST(req: Request): Promise<Response> {
  const body = await req.json().catch(() => ({}));
  const requestedWorkspaceOwner = browserWorkspaceOwner(body?.workspaceOwner);
  // The private bridge field is host-owned. A renderer or provider can request
  // its public workspace owner, but cannot forge the trusted field forwarded to
  // Electron after capability validation.
  delete body.__cortexWorkspaceOwner;
  delete body.workspaceOwner;
  const action = String(body.action || '');
  // Observe only actions the caller may access. The original gates still run below.
  let observable = false;
  try {
    const capability = assertBrowserCapability(req);
    const definition = internalBrowserActionDefinition(action);
    observable = Boolean(definition && (definition.exposure === 'agent' || !capability || isSkoolProductMcpRequest(req, action, Boolean(capability))));
  } catch { /* The original handler returns the authority error without extra reads. */ }
  const perform = async () => {
  try {
    const agentCapability = assertBrowserCapability(req);
    // `agentCapability` is the capability's browser *workspace owner*
    // (`session:<provider>:<id>`), not a session id. Turn authority is bound to
    // the provider session id, so compare against that claim; comparing the
    // owner never matches and blocked every DevTools/upload/inject action.
    const agentSessionId = agentCapability ? browserCapabilitySessionId(req) : null;
    const actionDefinition = internalBrowserActionDefinition(action);
    if (!actionDefinition) throw new BrowserRouteError(`Unknown action: ${action}`, 400);
    const skoolProductMcp = isSkoolProductMcpRequest(req, action, Boolean(agentCapability));
    if (action === 'skool-request' && !skoolProductMcp) {
      throw new BrowserRouteError('Skool requests require the Cortex product MCP.', 403);
    }
    if (agentCapability && actionDefinition.exposure !== 'agent' && !skoolProductMcp) {
      throw new BrowserRouteError('This browser action is not exposed to agent callers', 403);
    }
    if (isBrowserDevtoolsAction(action)) {
      if (!agentCapability) throw new BrowserRouteError('Cortex Browser DevTools require an authenticated provider turn', 403);
      const turnId = typeof body.__cortexDevtoolsTurnId === 'string' ? body.__cortexDevtoolsTurnId : '';
      const workspaceRoot = typeof body.__cortexDevtoolsWorkspaceRoot === 'string' ? body.__cortexDevtoolsWorkspaceRoot : '';
      if (!turnId || turnId.length > 512) throw new BrowserRouteError('Cortex Browser DevTools turn authority is unavailable', 403);
      if (!agentSessionId || approvalTurnSessionId(turnId) !== agentSessionId) {
        throw new BrowserRouteError('Cortex Browser DevTools turn authority does not match this browser capability', 403);
      }
      if (action === 'upload-file') {
        validateInternalBrowserActionBody(action, body);
        const denied = (body.files as unknown[]).find((file) => isDeniedUploadPath(String(file)));
        if (denied !== undefined) throw new BrowserRouteError(`Credential or key files cannot be uploaded: ${String(denied)}`, 403);
      }
      if (isMandatoryBrowserDevtoolsAction(action, body)) {
        const decision = await requestMandatoryApproval(turnId, {
          kind: 'tool',
          title: browserDevtoolsApprovalTitle(action),
          command: `cortex.${action}`,
          reason: 'This action can inspect or change the signed-in Cortex Browser page.',
          ...(action === 'upload-file' ? {
            body: `Upload into ${uploadTargetLabel(body)}:\n${(body.files as unknown[]).map((file) => `- ${String(file)}`).join('\n')}`,
          } : {}),
          // The user must see the code they approve, not an agent-written summary.
          ...(action === 'devtools-evaluate' && typeof body.functionDeclaration === 'string' ? {
            body: scriptApprovalPreview(body.functionDeclaration),
          } : {}),
          signature: `cortex-browser-devtools:${action}:${createHash('sha256').update(JSON.stringify({ action, pageId: body.pageId, selector: body.selector, files: body.files, functionDeclaration: body.functionDeclaration })).digest('hex')}`,
          source: 'provider-mcp',
          scopeKey: action,
        }, { signal: req.signal });
        assertApprovalStillAwaited(req);
        if (decision !== 'allow') throw new BrowserRouteError('Cortex Browser DevTools approval was denied', 403);
      }
      // These fields are overwritten after capability validation. A renderer or
      // model cannot choose an owner or escape its workspace through the body.
      body.__cortexDevtoolsOwner = createHash('sha256').update(`${turnId}:${new URL(req.url).origin}`).digest('hex');
      body.workspaceRoot = workspaceRoot;
    }
    // Only this route may name an injection owner or bridge target; both are
    // derived below from the validated capability, never taken from the body.
    delete body.__cortexInjectionOwner;
    delete body.__cortexApprovedOrigin;
    delete body.__cortexBridgeTarget;
    if (isBrowserInjectionAction(action)) {
      if (!agentCapability) throw new BrowserRouteError('Cortex Browser script injection requires an authenticated provider turn', 403);
      const turnId = typeof body.__cortexDevtoolsTurnId === 'string' ? body.__cortexDevtoolsTurnId : '';
      if (!turnId || turnId.length > 512) throw new BrowserRouteError('Cortex Browser script injection turn authority is unavailable', 403);
      if (!agentSessionId || approvalTurnSessionId(turnId) !== agentSessionId) {
        throw new BrowserRouteError('Cortex Browser script injection turn authority does not match this browser capability', 403);
      }
      // Reject malformed requests before asking the user to approve them.
      validateInternalBrowserActionBody(action, body);
      const bridgeTarget = action === 'inject-register' && body.bridge !== undefined
        ? browserBridgeTarget(turnId, agentSessionId)
        : null;
      if (isMandatoryBrowserInjectionAction(action)) {
        let injectionScope: string | undefined;
        if (action === 'inject-run') {
          const owner = browserWorkspaceOwner(agentCapability);
          if (!owner) throw new BrowserRouteError('Browser workspace unavailable', 403);
          const response = await proxyToElectronBrowser(req, {
            action: 'inject-target', pageId: body.pageId, __cortexWorkspaceOwner: owner,
          }, injectionBridgeHeaders());
          if (!response) throw new BrowserRouteError('Cortex Browser requires the Cortex desktop app.', 503);
          if (!response.ok) return response;
          const target = await response.json();
          if (!target?.pageId || typeof target.pageId !== 'string' || typeof target.origin !== 'string'
            || !/^https?:\/\//.test(target.origin) || new URL(target.origin).origin !== target.origin) {
            throw new BrowserRouteError('Invalid browser injection target', 409);
          }
          body.pageId = target.pageId;
          body.__cortexApprovedOrigin = target.origin;
          injectionScope = JSON.stringify([target.pageId, target.origin, body.world ?? 'isolated']);
          if (approvalTurnSessionId(turnId) !== agentSessionId) throw new BrowserRouteError('Browser turn changed', 403);
        }
        const code = String(action === 'inject-register-css' ? body.css : body.source);
        const decision = await requestMandatoryApproval(turnId, {
          kind: 'tool',
          title: browserInjectionApprovalTitle(action),
          command: `cortex.${action}`,
          reason: action === 'inject-run'
            ? `Scripts can read and change the signed-in page. Approve all covers different scripts only on ${body.__cortexApprovedOrigin} in this tab and world (${body.world ?? 'isolated'}) for this chat session, until permissions are reset or Cortex restarts.`
            : 'This keeps code running in every matching signed-in Cortex Browser page until it is removed or expires.',
          body: browserInjectionApprovalBody(action, body, code, bridgeTarget),
          signature: `cortex-browser-inject:${action}:${createHash('sha256').update(JSON.stringify({
            action, pageId: body.pageId, urlPattern: body.urlPattern, world: body.world, runAt: body.runAt, code,
            ...(bridgeTarget ? { bridge: normalizeBridgeConfig(body.bridge), bridgeSession: bridgeTarget.sessionId } : {}),
          })).digest('hex')}`,
          source: 'provider-mcp',
          scopeKey: action,
        }, { signal: req.signal, injectionScope });
        assertApprovalStillAwaited(req);
        if (approvalTurnSessionId(turnId) !== agentSessionId) throw new BrowserRouteError('Browser turn changed', 403);
        if (decision !== 'allow') throw new BrowserRouteError('Cortex Browser script injection was denied', 403);
      }
      // Registrations belong to the session (the capability), so later turns
      // of the same chat can list and remove them.
      body.__cortexInjectionOwner = createHash('sha256').update(`inject:${agentCapability}:${new URL(req.url).origin}`).digest('hex');
      if (bridgeTarget) body.__cortexBridgeTarget = bridgeTarget;
    }
    validateInternalBrowserActionBody(action, body);
    // The Electron bridge is private to Next. Overwrite this marker instead of
    // trusting a renderer-supplied body field so only a validated host-injected
    // Cortex MCP call can receive trusted browser semantics downstream.
    const workspaceOwner = browserWorkspaceOwner(
      agentCapability
        ? (actionDefinition.exposure === 'agent' ? agentCapability : null)
        : requestedWorkspaceOwner,
    );
    const proxied = await proxyToElectronBrowser(req, {
      ...body,
      __cortexTrustedAgent: Boolean(agentCapability),
      ...(workspaceOwner ? { __cortexWorkspaceOwner: workspaceOwner } : {}),
    }, isBrowserInjectionAction(action) ? injectionBridgeHeaders() : undefined);
    if (!proxied) {
      throw new BrowserRouteError('Cortex Browser requires the Cortex desktop app.', 503);
    }
    return proxied;
  } catch (e: any) {
    const message = e.message || 'Internal browser failed';
    return NextResponse.json(
      { error: message, message },
      { status: browserErrorStatus(e) },
    );
  }
  };
  if (!observable) return perform();
  const headers = new Headers(req.headers);
  headers.delete('content-length'); headers.set('content-type', 'application/json');
  return withBrowserUseDiagnostics(body, perform, {
    snapshot: () => GET(new Request(new URL('/api/internal-browser?screenshot=0', req.url), { headers })),
    diagnostics: pageId => POST(new Request(req.url, { method: 'POST', headers,
      body: JSON.stringify({ action: 'diagnostics-summary', pageId, limit: 100 }) })),
  });
}

function assertBrowserCapability(req: Request): string | null {
  const token = req.headers.get('x-cortex-browser-capability') || '';
  if (!token) return null;
  if (!validateInternalBrowserCapability(token, new URL(req.url).origin)) {
    throw new BrowserRouteError('Invalid Cortex browser capability', 403);
  }
  const sessionId = internalBrowserCapabilitySessionId(token, new URL(req.url).origin);
  if (isDelegatedChildSession(sessionId)) throw new BrowserRouteError('Delegated subagents cannot use the Cortex browser.', 403);
  return internalBrowserCapabilityWorkspaceOwner(token, new URL(req.url).origin);
}

function browserCapabilitySessionId(req: Request): string | null {
  const token = req.headers.get('x-cortex-browser-capability') || '';
  return token ? internalBrowserCapabilitySessionId(token, new URL(req.url).origin) : null;
}

/**
 * `skool-request` stays server-only so it never reaches the generic browser
 * command enum. The product MCP proves its host-issued browser capability and
 * its fixed identity; Electron still enforces Skool's narrow fixed path/body
 * allowlist and refuses any unlisted social or account mutation.
 */
function isSkoolProductMcpRequest(req: Request, action: string, hasCapability: boolean): boolean {
  return action === 'skool-request'
    && hasCapability
    && req.headers.get('x-cortex-product-mcp') === 'skool';
}

let bridgeUrlCache: { value: string | null; checkedAt: number } = { value: null, checkedAt: 0 };

async function proxyToElectronBrowser(
  req: Request,
  body?: unknown,
  extraHeaders?: Record<string, string>,
): Promise<NextResponse | null> {
  const bridgeUrl = await electronBrowserBridgeUrl();
  if (!bridgeUrl) return null;

  const sourceUrl = new URL(req.url);
  const targetUrl = new URL(bridgeUrl);
  targetUrl.search = sourceUrl.search;

  try {
    const res = await fetch(targetUrl, {
      method: req.method,
      headers: body === undefined
        ? extraHeaders
        : { 'Content-Type': 'application/json', ...extraHeaders },
      body: body === undefined ? undefined : JSON.stringify(body),
      cache: 'no-store',
    });
    const data = await parseElectronBridgeResponse(res);
    const status = electronBridgeResponseStatus(res, data);
    const payload = status >= 400
      && data
      && typeof data === 'object'
      && !Array.isArray(data)
      && typeof (data as Record<string, unknown>).error === 'string'
      && typeof (data as Record<string, unknown>).message !== 'string'
      ? { ...(data as Record<string, unknown>), message: (data as Record<string, unknown>).error }
      : data;
    return NextResponse.json(payload, { status });
  } catch (err) {
    if (process.env.ELECTRON_INTERNAL_BROWSER_URL) {
      throw err;
    }
    bridgeUrlCache = { value: null, checkedAt: Date.now() };
    return null;
  }
}

function browserWorkspaceOwner(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const owner = value.trim();
  return owner.length > 0 && owner.length <= 512 && !/[\s\x00-\x1f\x7f]/.test(owner)
    ? owner
    : null;
}

async function electronBrowserBridgeUrl(): Promise<string | null> {
  const configured = normalizeBridgeUrl(process.env.ELECTRON_INTERNAL_BROWSER_URL);
  if (configured) return configured;

  const now = Date.now();
  if (now - bridgeUrlCache.checkedAt < 2500) return bridgeUrlCache.value;

  const candidate = 'http://127.0.0.1:3221/api/internal-browser';
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const controller = new AbortController();
    timer = setTimeout(() => controller.abort(), 250);
    const res = await fetch(`${candidate}?screenshot=0`, {
      signal: controller.signal,
      cache: 'no-store',
    });
    bridgeUrlCache = {
      value: res.ok ? candidate : null,
      checkedAt: now,
    };
  } catch {
    bridgeUrlCache = { value: null, checkedAt: now };
  } finally {
    if (timer) clearTimeout(timer);
  }

  return bridgeUrlCache.value;
}

function normalizeBridgeUrl(value: string | undefined): string | null {
  if (!value) return null;
  try {
    const url = new URL(value);
    if (url.protocol !== 'http:' || (url.hostname !== '127.0.0.1' && url.hostname !== 'localhost')) return null;
    if (url.pathname !== '/api/internal-browser') url.pathname = '/api/internal-browser';
    return url.toString();
  } catch {
    return null;
  }
}

class BrowserRouteError extends Error {
  constructor(message: string, public status: number) {
    super(message);
  }
}

function requiredFiniteBodyNumber(body: Record<string, unknown>, key: string): number {
  const value = finiteInternalBrowserActionNumber(body[key]);
  if (value === null) {
    throw new BrowserRouteError(`${key} is required and must be finite`, 400);
  }
  return value;
}

function optionalFiniteBodyNumber(body: Record<string, unknown>, key: string, fallback: number): number {
  if (body[key] === undefined) return fallback;
  return requiredFiniteBodyNumber(body, key);
}

function validateInternalBrowserActionBody(action: string, rawBody: unknown): void {
  if (!rawBody || typeof rawBody !== 'object' || Array.isArray(rawBody)) {
    throw new BrowserRouteError('request body must be an object', 400);
  }
  const body = rawBody as Record<string, any>;
  if (action === 'start-whop-purchase-restore') {
    if (Object.keys(body).some((key) => !['action', 'productId'].includes(key))
      || !['cortex', 'w3i'].includes(body.productId)) {
      throw new BrowserRouteError('Invalid Whop purchase restore request', 400);
    }
  }
  if (action === 'cancel-whop-purchase-restore') {
    if (Object.keys(body).some((key) => !['action', 'restoreId'].includes(key))
      || typeof body.restoreId !== 'string' || !/^[a-f0-9-]{36}$/i.test(body.restoreId)) {
      throw new BrowserRouteError('Invalid Whop purchase restore cancellation', 400);
    }
  }
  if (body.pageId !== undefined && (typeof body.pageId !== 'string' || !body.pageId.trim())) {
    throw new BrowserRouteError('pageId must be a non-empty string', 400);
  }

  if (['start', 'navigate'].includes(action) && body.settle !== undefined) {
    body.settle = browserSettleOptions(body.settle);
  }
  if (action === 'set-viewport' && body.reset !== true) {
    const width = requiredFiniteBodyNumber(body, 'width');
    if (!Number.isInteger(width) || width < 320 || width > 3840) {
      throw new BrowserRouteError('width must be an integer between 320 and 3840', 400);
    }
  }
  if (action === 'query-elements') {
    validateOptionalString(body, 'selector', 512);
    validateOptionalString(body, 'text', 200);
    validateOptionalString(body, 'role', 80);
    if (body.limit !== undefined) {
      const limit = requiredFiniteBodyNumber(body, 'limit');
      if (!Number.isInteger(limit) || limit < 1 || limit > 100) {
        throw new BrowserRouteError('limit must be an integer between 1 and 100', 400);
      }
    }
  }
  if (['inspect', 'click', 'hover'].includes(action)) browserActionTarget(body, { required: true });
  if (action === 'click' && body.settle !== undefined) body.settle = browserSettleOptions(body.settle);
  if (action === 'type') {
    if (typeof body.text !== 'string') throw new BrowserRouteError('text is required', 400);
    if (body.text.length > 2000) throw new BrowserRouteError('text must be at most 2000 characters', 400);
    browserActionTarget(body, { legacyFocus: true });
  }
  if (action === 'press') {
    if (typeof body.key !== 'string' || !body.key) throw new BrowserRouteError('key is required', 400);
    browserActionTarget(body, { legacyFocus: true });
  }
  if (action === 'scroll') {
    optionalFiniteBodyNumber(body, 'deltaX', 0);
    requiredFiniteBodyNumber(body, 'deltaY');
    browserActionTarget(body, { legacyFocus: true });
  }
  if (action === 'select-option') {
    browserActionTarget(body, { required: true });
    browserOptionSelection(body);
  }
  if (action === 'drag') {
    browserActionTarget(body.from, { required: true });
    browserActionTarget(body.to, { required: true });
    if (body.steps !== undefined) {
      const steps = requiredFiniteBodyNumber(body, 'steps');
      if (!Number.isInteger(steps) || steps < 1 || steps > 40) {
        throw new BrowserRouteError('steps must be an integer between 1 and 40', 400);
      }
    }
  }
  if (action === 'wait-for') Object.assign(body, browserWaitOptions(body));
  if (action === 'devtools-evaluate') {
    if (typeof body.functionDeclaration !== 'string' || !body.functionDeclaration || body.functionDeclaration.length > 32 * 1024) {
      throw new BrowserRouteError('functionDeclaration must be 1–32768 characters', 400);
    }
    if (body.arguments !== undefined && !Array.isArray(body.arguments)) throw new BrowserRouteError('arguments must be an array', 400);
  }
  if (action === 'inject-run' || action === 'inject-register') {
    if (typeof body.source !== 'string' || !body.source.trim() || body.source.length > 32 * 1024) {
      throw new BrowserRouteError('source must be 1–32768 characters', 400);
    }
    if (body.world !== undefined && body.world !== 'isolated' && body.world !== 'main') {
      throw new BrowserRouteError('world must be isolated or main', 400);
    }
    const syntaxProblem = injectionScriptBodyProblem(body.source);
    if (syntaxProblem) throw new BrowserRouteError(syntaxProblem, 400);
  }
  if (action === 'inject-register' && body.runAt !== undefined && body.runAt !== 'document-end' && body.runAt !== 'document-start') {
    throw new BrowserRouteError('runAt must be document-end or document-start', 400);
  }
  if (action === 'inject-register' && body.bridge !== undefined) {
    if (body.world === 'main' || body.runAt === 'document-start') {
      throw new BrowserRouteError('A session bridge script must use world "isolated" and runAt "document-end"', 400);
    }
    try {
      normalizeBridgeConfig(body.bridge);
    } catch (error) {
      throw new BrowserRouteError(error instanceof Error ? error.message : 'bridge is invalid', 400);
    }
  }
  if (action !== 'inject-register' && body.bridge !== undefined) {
    throw new BrowserRouteError('bridge is only available for inject-register', 400);
  }
  if (action === 'inject-register-css' && (typeof body.css !== 'string' || !body.css.trim() || body.css.length > 64 * 1024)) {
    throw new BrowserRouteError('css must be 1–65536 characters', 400);
  }
  if (action === 'inject-register' || action === 'inject-register-css') {
    if (typeof body.urlPattern !== 'string' || !body.urlPattern.trim() || body.urlPattern.length > 512) {
      throw new BrowserRouteError('urlPattern is required (at most 512 characters)', 400);
    }
    const patternProblem = injectionUrlPatternProblem(body.urlPattern);
    if (patternProblem) throw new BrowserRouteError(patternProblem, 400);
    const ttl = body.ttlMinutes;
    if (ttl !== undefined && (typeof ttl !== 'number' || !Number.isInteger(ttl) || ttl < 1 || ttl > 1440)) {
      throw new BrowserRouteError('ttlMinutes must be an integer between 1 and 1440', 400);
    }
  }
  if (action === 'inject-remove' && body.all !== true && (typeof body.injectionId !== 'string' || !body.injectionId)) {
    throw new BrowserRouteError('injectionId or all:true is required', 400);
  }
  if (action === 'devtools-emulate' && body.reset !== undefined && typeof body.reset !== 'boolean') {
    throw new BrowserRouteError('reset must be a boolean', 400);
  }
  if (action === 'devtools-profile' && !['metrics', 'trace-start', 'trace-stop', 'heap-snapshot'].includes(String(body.actionName || body.profileAction || ''))) {
    throw new BrowserRouteError('profileAction must be metrics, trace-start, trace-stop, or heap-snapshot', 400);
  }
  if (action === 'fill-form' && (!Array.isArray(body.fields) || body.fields.length < 1 || body.fields.length > 32)) {
    throw new BrowserRouteError('fill-form requires 1–32 fields', 400);
  }
  if (action === 'upload-file') {
    if (!Array.isArray(body.files) || body.files.length < 1 || body.files.length > 10
      || body.files.some((file: unknown) => typeof file !== 'string' || !file.trim())) {
      throw new BrowserRouteError('upload-file requires 1–10 file paths', 400);
    }
    browserActionTarget(body, { required: true });
  }
}

function uploadTargetLabel(body: Record<string, unknown>): string {
  if (typeof body.ref === 'string') return `element ${body.ref}`;
  if (typeof body.selector === 'string') return body.selector;
  return `point (${String(body.x)}, ${String(body.y)})`;
}

function isBrowserDevtoolsAction(action: string): boolean {
  return ['devtools-read', 'devtools-evaluate', 'devtools-emulate', 'devtools-profile', 'devtools-cleanup', 'fill-form', 'upload-file', 'handle-dialog'].includes(action);
}

function isMandatoryBrowserDevtoolsAction(action: string, body: Record<string, unknown>): boolean {
  if (['devtools-evaluate', 'devtools-emulate', 'upload-file', 'handle-dialog', 'fill-form'].includes(action)) return true;
  if (action !== 'devtools-profile') return false;
  return String(body.profileAction || body.actionName || '') !== 'metrics';
}

function browserDevtoolsApprovalTitle(action: string): string {
  const labels: Record<string, string> = {
    'devtools-evaluate': 'Run JavaScript in Cortex Browser',
    'devtools-emulate': 'Change Cortex Browser emulation',
    'devtools-profile': 'Capture Cortex Browser profile',
    'upload-file': 'Upload workspace files to Cortex Browser',
    'handle-dialog': 'Handle Cortex Browser dialog',
    'fill-form': 'Fill Cortex Browser form fields',
  };
  return labels[action] || 'Use Cortex Browser DevTools';
}

const BROWSER_INJECTION_ACTIONS = new Set(['inject-run', 'inject-register', 'inject-register-css', 'inject-list', 'inject-remove']);

function isBrowserInjectionAction(action: string): boolean {
  return BROWSER_INJECTION_ACTIONS.has(action);
}

function isMandatoryBrowserInjectionAction(action: string): boolean {
  return action === 'inject-run' || action === 'inject-register' || action === 'inject-register-css';
}

function browserInjectionApprovalTitle(action: string): string {
  const labels: Record<string, string> = {
    'inject-run': 'Run a script in Cortex Browser',
    'inject-register': 'Keep a script running in Cortex Browser',
    'inject-register-css': 'Keep a stylesheet applied in Cortex Browser',
  };
  return labels[action] || 'Inject into Cortex Browser';
}

const APPROVAL_PREVIEW_CHARS = 2_000;

function scriptApprovalPreview(code: string): string {
  const digest = createHash('sha256').update(code).digest('hex');
  const preview = code.length > APPROVAL_PREVIEW_CHARS
    ? `${code.slice(0, APPROVAL_PREVIEW_CHARS)}\n… (${code.length - APPROVAL_PREVIEW_CHARS} more characters)`
    : code;
  return `${preview}\n\nsha256: ${digest}`;
}

/**
 * The session a bridge script resumes: the provider session of the turn that
 * registered it. Resolved from the approval turn the capability already
 * authenticated, so a script can never name a different session.
 */
function browserBridgeTarget(turnId: string, capabilitySessionId: string): BrowserBridgeTarget {
  const identity = liveTurnIdentity(turnId);
  if (!identity?.slug || !identity.sessionId || identity.sessionId !== capabilitySessionId) {
    throw new BrowserRouteError('The session bridge needs a saved chat session; send another message in this chat, then register again.', 409);
  }
  const cwd = slugToCwd(identity.slug);
  return {
    provider: identity.provider,
    slug: identity.slug,
    sessionId: identity.sessionId,
    // Inside the session cwd so non-interactive CLIs may read the screenshot.
    uploadsDir: path.join(cwd ? path.join(cwd, '.uploads') : UPLOADS_DIR, 'browser-bridge'),
  };
}

function browserInjectionApprovalBody(
  action: string,
  body: Record<string, unknown>,
  code: string,
  bridgeTarget: BrowserBridgeTarget | null = null,
): string {
  const lines = action === 'inject-run'
    ? [`Page: ${typeof body.pageId === 'string' ? body.pageId : 'active page'}`, `World: ${body.world === 'main' ? 'main (page JavaScript)' : 'isolated'}`]
    : [
      `Persistent on pages matching: ${String(body.urlPattern)}`,
      `Expires after: ${body.ttlMinutes === undefined ? 720 : Number(body.ttlMinutes)} minutes`,
      ...(action === 'inject-register'
        ? [`World: ${body.world === 'main' ? 'main (page JavaScript)' : 'isolated'}`, `Runs at: ${body.runAt === 'document-start' ? 'document-start' : 'document-end'}`]
        : []),
    ];
  const bridge = bridgeTarget ? `\n\n${bridgeApprovalSummary(normalizeBridgeConfig(body.bridge), bridgeTarget)}` : '';
  return `${lines.join('\n')}${bridge}\n\n${scriptApprovalPreview(code)}`;
}

/**
 * A late Allow must not run an action the agent already gave up on: the MCP
 * call timed out or the turn went away, so nobody would receive the result and
 * the agent may retry. Refuse instead of acting unobserved.
 */
function assertApprovalStillAwaited(req: Request): void {
  if (req.signal.aborted) {
    throw new BrowserRouteError('The approval arrived after the request was abandoned; nothing was run. Ask again if it is still needed.', 409);
  }
}

function injectionBridgeHeaders(): Record<string, string> {
  const token = process.env.ELECTRON_WEB_CONVERSATION_TOKEN;
  return token ? { 'x-cortex-web-conversation-token': token } : {};
}

function validateOptionalString(body: Record<string, unknown>, key: string, maxLength: number): void {
  if (body[key] === undefined) return;
  if (typeof body[key] !== 'string') throw new BrowserRouteError(`${key} must be a string`, 400);
  if (String(body[key]).length > maxLength) {
    throw new BrowserRouteError(`${key} must be at most ${maxLength} characters`, 400);
  }
}

function browserActionTarget(
  rawValue: unknown,
  options: { required?: boolean; legacyFocus?: boolean } = {},
): BrowserActionTarget | null {
  const body = rawValue && typeof rawValue === 'object' && !Array.isArray(rawValue)
    ? rawValue as Record<string, unknown>
    : {};
  const coordinatePresent = body.x !== undefined || body.y !== undefined;
  const focusSupplied = options.legacyFocus === true && body.focus !== undefined;
  const focus = focusSupplied && body.focus && typeof body.focus === 'object' && !Array.isArray(body.focus)
    ? body.focus as Record<string, unknown>
    : null;
  if (focusSupplied && !focus) throw new BrowserRouteError('focus must contain finite x and y coordinates', 400);
  const focusPresent = !!focus;
  const refSupplied = body.ref !== undefined;
  const selectorSupplied = body.selector !== undefined;
  if (refSupplied && (typeof body.ref !== 'string' || !body.ref.trim())) {
    throw new BrowserRouteError('ref must be a non-empty string', 400);
  }
  if (selectorSupplied && (typeof body.selector !== 'string' || !body.selector.trim())) {
    throw new BrowserRouteError('selector must be a non-empty string', 400);
  }
  const refPresent = refSupplied;
  const selectorPresent = selectorSupplied;
  const modeCount = Number(coordinatePresent || focusPresent) + Number(refPresent) + Number(selectorPresent);
  if (modeCount > 1 || (coordinatePresent && focusPresent)) {
    throw new BrowserRouteError('provide exactly one target mode: coordinates, ref, or selector', 400);
  }
  if (modeCount === 0) {
    if (body.matchIndex !== undefined) throw new BrowserRouteError('matchIndex requires a selector target', 400);
    if (options.required) throw new BrowserRouteError('a coordinate, ref, or selector target is required', 400);
    return null;
  }
  if (coordinatePresent || focusPresent) {
    const point = focusPresent ? focus! : body;
    const x = finiteInternalBrowserActionNumber(point.x);
    const y = finiteInternalBrowserActionNumber(point.y);
    if (x === null || y === null) throw new BrowserRouteError('coordinate targets require finite x and y', 400);
    if (body.matchIndex !== undefined) throw new BrowserRouteError('matchIndex requires a selector target', 400);
    return { mode: 'point', point: { x, y } };
  }
  if (refPresent) {
    const ref = String(body.ref).trim();
    if (!/^e[1-9]\d*-\d+$/.test(ref)) throw new BrowserRouteError('ref must match e<epoch>-<index>', 400);
    if (body.matchIndex !== undefined) throw new BrowserRouteError('matchIndex requires a selector target', 400);
    return { mode: 'ref', ref };
  }
  const selector = String(body.selector).trim();
  if (selector.length > 512) throw new BrowserRouteError('selector must be at most 512 characters', 400);
  const matchIndex = body.matchIndex === undefined ? 0 : Number(body.matchIndex);
  if (!Number.isInteger(matchIndex) || matchIndex < 0 || matchIndex > 10_000) {
    throw new BrowserRouteError('matchIndex must be an integer between 0 and 10000', 400);
  }
  return { mode: 'selector', selector, matchIndex };
}

function browserOptionSelection(body: Record<string, unknown>): { kind: 'value' | 'label' | 'index'; value: string | number } {
  const modes = (['value', 'label', 'index'] as const).filter((key) => body[key] !== undefined);
  if (modes.length !== 1) {
    throw new BrowserRouteError('select-option requires exactly one of value, label, or index', 400);
  }
  const kind = modes[0];
  if (kind === 'index') {
    const index = Number(body.index);
    if (!Number.isInteger(index) || index < 0) throw new BrowserRouteError('index must be a non-negative integer', 400);
    return { kind, value: index };
  }
  return { kind, value: String(body[kind]) };
}

function browserWaitOptions(rawValue: unknown): Record<string, unknown> {
  if (!rawValue || typeof rawValue !== 'object' || Array.isArray(rawValue)) {
    throw new BrowserRouteError('wait options must be an object', 400);
  }
  const value = rawValue as Record<string, unknown>;
  const keys = ['selector', 'text', 'urlContains', 'state'] as const;
  const present = keys.filter((key) => typeof value[key] === 'string' && String(value[key]).trim().length > 0);
  if (present.length !== 1) {
    throw new BrowserRouteError('wait-for requires exactly one of selector, text, urlContains, or state', 400);
  }
  const kind = present[0];
  const condition = String(value[kind]).trim();
  if (kind === 'selector' && condition.length > 512) throw new BrowserRouteError('selector must be at most 512 characters', 400);
  if (kind === 'text' && condition.length > 200) throw new BrowserRouteError('text must be at most 200 characters', 400);
  if (kind === 'urlContains' && condition.length > 2000) throw new BrowserRouteError('urlContains must be at most 2000 characters', 400);
  if (kind === 'state' && !['load', 'network-idle'].includes(condition)) {
    throw new BrowserRouteError('state must be load or network-idle', 400);
  }
  if (value.absent !== undefined && typeof value.absent !== 'boolean') {
    throw new BrowserRouteError('absent must be a boolean', 400);
  }
  if (value.absent === true && !['selector', 'text'].includes(kind)) {
    throw new BrowserRouteError('absent is supported only with selector or text waits', 400);
  }
  const rawTimeout = value.timeoutMs === undefined ? 5000 : requiredFiniteBodyNumber(value, 'timeoutMs');
  return {
    [kind]: condition,
    ...(value.absent === true ? { absent: true } : {}),
    timeoutMs: Math.max(0, Math.min(10_000, Math.round(rawTimeout))),
  };
}

function browserSettleOptions(value: unknown): Record<string, unknown> | undefined {
  if (value === undefined) return undefined;
  return browserWaitOptions(value);
}

function browserErrorStatus(error: unknown): number {
  if (error instanceof BrowserRouteError) return error.status;
  const status = Number((error as { status?: unknown } | null)?.status);
  return Number.isInteger(status) && status >= 400 && status <= 599 ? status : 500;
}

async function parseElectronBridgeResponse(res: Response): Promise<unknown> {
  const text = await res.text();
  if (!text.trim()) {
    if (res.ok) return {};
    return {
      error: `Electron internal browser bridge returned an empty response (HTTP ${res.status}).`,
      code: 'INTERNAL_BROWSER_BRIDGE_EMPTY_RESPONSE',
    };
  }
  try {
    return JSON.parse(text);
  } catch {
    const contentType = res.headers.get('content-type')?.split(';')[0]?.trim().toLowerCase() || 'unknown';
    const looksHtml = contentType === 'text/html' || /^<!doctype html>|^<html[\s>]/i.test(text.trim());
    const preview = summarizeUnexpectedElectronBridgeBody(text);
    return {
      error: `Electron internal browser bridge returned ${looksHtml ? 'HTML' : 'non-JSON'} instead of JSON (HTTP ${res.status}).`,
      code: 'INTERNAL_BROWSER_BRIDGE_BAD_RESPONSE',
      ...(preview ? { detail: preview } : {}),
    };
  }
}

function electronBridgeResponseStatus(res: Response, payload: unknown): number {
  if (
    res.ok
    && payload
    && typeof payload === 'object'
    && typeof (payload as { error?: unknown }).error === 'string'
  ) {
    return 502;
  }
  return res.status;
}

function summarizeUnexpectedElectronBridgeBody(text: string): string | undefined {
  const collapsed = text
    .replace(/<!doctype[^>]*>/gi, ' ')
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  const preview = collapsed || text.replace(/\s+/g, ' ').trim();
  if (!preview) return undefined;
  return preview.length > 180 ? `${preview.slice(0, 177)}...` : preview;
}
