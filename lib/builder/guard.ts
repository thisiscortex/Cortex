// Shared request handling for /api/builder.
//
// Three rules hold for every endpoint:
//  1. the add-on must be installed (an uninstalled product has no runtime API);
//  2. request bodies are validated against an exact field allowlist, mirroring
//     `exactObject` in the standalone app — an unexpected field is a rejected
//     request, not an ignored one;
//  3. errors are redacted before they leave the process, because GitHub error
//     bodies and git stderr can echo the token back.

import { NextResponse } from 'next/server';
import { CORTEX_BUILDER_PRODUCT_ID } from '../appstore';
import { loadSettings } from '../settings';
import { legacyInstalledProductIsBacked } from '../appstore/legacy-install-evidence';
import { redact } from './core';
import { builderState } from './store';
import { isBuilderMcpToken } from './status';

export const MCP_TOKEN_HEADER = 'x-cortex-builder-token';

export function builderInstalled(): boolean {
  try {
    return legacyInstalledProductIsBacked(
      CORTEX_BUILDER_PRODUCT_ID,
      loadSettings().installedProducts?.[CORTEX_BUILDER_PRODUCT_ID] === true,
    );
  } catch {
    return false;
  }
}

/** The setup route needs the provisional flag while it creates the evidence. */
export function builderInstallRequested(): boolean {
  try {
    return loadSettings().installedProducts?.[CORTEX_BUILDER_PRODUCT_ID] === true;
  } catch {
    return false;
  }
}

/** True when the request came from the cortex_builder MCP child rather than the
 *  renderer. Confirmation decisions reject this caller by design. */
export function isMcpRequest(req: Request): boolean {
  return isBuilderMcpToken(req.headers.get(MCP_TOKEN_HEADER));
}

export const UI_HEADER = 'x-cortex-builder-ui';

/** True for a request made by Cortex's own release studio when the user clicks.
 *  A click is a human decision, so it may confirm a release. What keeps a web
 *  page or another site from doing the same:
 *  - the browser sets Sec-Fetch-Site, and a page on another origin cannot forge
 *    it, so only same-origin requests pass;
 *  - the Host must be the loopback server itself, which also stops DNS
 *    rebinding (the attacker's name would be the Host);
 *  - the custom header makes any cross-origin attempt need a CORS preflight,
 *    which this API never grants.
 *  A request carrying the MCP token is never treated as a click. */
export function isUserInterfaceRequest(req: Request): boolean {
  if (isMcpRequest(req)) return false;
  if (req.headers.get(UI_HEADER) !== '1') return false;
  if (req.headers.get('sec-fetch-site') !== 'same-origin') return false;
  const host = req.headers.get('host') || '';
  if (!/^(?:127\.0\.0\.1|localhost|\[::1\]):\d{1,5}$/.test(host)) return false;
  const origin = req.headers.get('origin');
  return !origin || origin === `http://${host}`;
}

export function exactObject<T extends Record<string, unknown>>(value: unknown, keys: string[]): T {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('Invalid request');
  const unexpected = Object.keys(value as Record<string, unknown>).find((key) => !keys.includes(key));
  if (unexpected) throw new Error(`Unexpected request field: ${unexpected}`);
  return value as T;
}

export function errorResponse(error: unknown, status = 400): NextResponse {
  const auth = builderState().auth;
  const message = redact(
    error instanceof Error ? error.message : 'Cortex Builder request failed',
    [auth?.accessToken],
  );
  const code = (error as { code?: string })?.code;
  return NextResponse.json({ error: message, code: code || null }, { status });
}

/** Wraps a handler with the install gate and error redaction. */
export async function withBuilder<T>(run: () => Promise<T>): Promise<NextResponse> {
  if (!builderInstalled()) {
    return NextResponse.json({ error: 'Cortex Builder is not installed' }, { status: 404 });
  }
  try {
    return NextResponse.json(await run());
  } catch (error) {
    return errorResponse(error);
  }
}

export async function withBuilderSetup<T>(run: () => Promise<T>): Promise<NextResponse> {
  if (!builderInstallRequested()) {
    return NextResponse.json({ error: 'Cortex Builder setup was not requested' }, { status: 404 });
  }
  try {
    return NextResponse.json(await run());
  } catch (error) {
    return errorResponse(error);
  }
}

export async function jsonBody(req: Request): Promise<Record<string, unknown>> {
  const body = await req.json().catch(() => ({}));
  if (!body || typeof body !== 'object' || Array.isArray(body)) throw new Error('Expected a JSON object');
  return body as Record<string, unknown>;
}
