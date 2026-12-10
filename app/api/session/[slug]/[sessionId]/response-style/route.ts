import { NextResponse } from 'next/server';
import { normalizeEngineKind } from '@/lib/engines';
import { getScopedSessionSettings, setScopedSessionSettings } from '@/lib/session-settings';
import { sessionCatalogHomeIdentity } from '@/lib/session-catalog/service';
import { resolveResponseStyleForTurn } from '@/lib/response-style/resolve';
import type { ResponseStyleSessionOverride } from '@/lib/response-style/types';
import type { ResponseStyleRef } from '@/lib/response-style/types';
import { findInstalledResponseStyle } from '@/lib/response-style/discovery';
import { isTrustedResponseStyleMutation } from '@/lib/response-style/request-security';
import { assertCanonicalResponseStyleSession } from '@/lib/response-style/session';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

function requestedOverride(value: unknown): ResponseStyleSessionOverride | null {
  if (value === 'inherit' || value === 'normal' || value === 'off') return value;
  if (value && typeof value === 'object' && typeof (value as ResponseStyleRef).appId === 'string' && typeof (value as ResponseStyleRef).styleId === 'string') {
    const ref = value as ResponseStyleRef;
    return findInstalledResponseStyle(ref) ? ref : null;
  }
  return null;
}

function responsePayload(slug: string, sessionId: string, provider: NonNullable<ReturnType<typeof normalizeEngineKind>>) {
  // This read is the canonical provider/slug/session check. It prevents a
  // caller from writing a preference row for an arbitrary guessed session id.
  assertCanonicalResponseStyleSession(provider, slug, sessionId);
  const providerHomeKey = sessionCatalogHomeIdentity(provider);
  const resolution = resolveResponseStyleForTurn({ provider, sessionId, providerHomeKey });
  return {
    override: getScopedSessionSettings({ provider, providerHomeKey, sessionId }).responseStyleOverride,
    effectiveStyleId: resolution.effectiveStyle?.id ?? null,
    effectiveStyle: resolution.effectiveStyle,
    providerStatus: resolution.provider,
  };
}

function canonicalProvider(req: Request): NonNullable<ReturnType<typeof normalizeEngineKind>> | null {
  return normalizeEngineKind(new URL(req.url).searchParams.get('provider'));
}

function routeError(error: unknown): NextResponse {
  const status = typeof (error as { status?: unknown })?.status === 'number'
    ? (error as { status: number }).status
    : 500;
  return NextResponse.json({ error: error instanceof Error ? error.message : 'Could not read response-style state' }, { status });
}

export async function GET(
  req: Request,
  { params }: { params: Promise<{ slug: string; sessionId: string }> },
) {
  const provider = canonicalProvider(req);
  if (!provider) return NextResponse.json({ error: 'provider must name a local Cortex provider' }, { status: 400 });
  const { slug, sessionId } = await params;
  try {
    return NextResponse.json(responsePayload(slug, sessionId, provider), { headers: { 'Cache-Control': 'no-store' } });
  } catch (error) {
    return routeError(error);
  }
}

export async function PUT(
  req: Request,
  { params }: { params: Promise<{ slug: string; sessionId: string }> },
) {
  if (!isTrustedResponseStyleMutation(req)) {
    return NextResponse.json({ error: 'Response-style changes must come from Cortex.' }, { status: 403 });
  }
  const provider = canonicalProvider(req);
  if (!provider) return NextResponse.json({ error: 'provider must name a local Cortex provider' }, { status: 400 });
  const body = await req.json().catch(() => null);
  const override = requestedOverride(body?.override);
  if (!override) return NextResponse.json({ error: 'override must be inherit, normal, off, or an installed { appId, styleId } reference' }, { status: 400 });
  const { slug, sessionId } = await params;
  try {
    const current = responsePayload(slug, sessionId, provider);
    if (!current.providerStatus.supported && override !== 'inherit') {
      return NextResponse.json({ error: current.providerStatus.reason || 'Response styles are unavailable for this provider.' }, { status: 409 });
    }
    setScopedSessionSettings({ provider, providerHomeKey: sessionCatalogHomeIdentity(provider), sessionId }, { responseStyleOverride: override });
    return NextResponse.json(responsePayload(slug, sessionId, provider), { headers: { 'Cache-Control': 'no-store' } });
  } catch (error) {
    return routeError(error);
  }
}
