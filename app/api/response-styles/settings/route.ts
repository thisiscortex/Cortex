import { NextResponse } from 'next/server';
import { findInstalledResponseStyle, listInstalledResponseStyles } from '@/lib/response-style/discovery';
import { responseStyleSettings, setDefaultResponseStyle } from '@/lib/response-style/settings';
import { responseStyleProviderStatuses } from '@/lib/response-style/support';
import type { ResponseStyleRef } from '@/lib/response-style/types';
import { isTrustedResponseStyleMutation } from '@/lib/response-style/request-security';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

function payload() {
  return {
    settings: responseStyleSettings(),
    styles: listInstalledResponseStyles(),
    providers: responseStyleProviderStatuses(),
  };
}

export async function GET() {
  return NextResponse.json(payload(), { headers: { 'Cache-Control': 'no-store' } });
}

function requestedStyle(value: unknown): ResponseStyleRef | null | undefined {
  if (value === null) return null;
  if (!value || typeof value !== 'object' || Array.isArray(value)) return undefined;
  const raw = value as Record<string, unknown>;
  if (typeof raw.appId !== 'string' || typeof raw.styleId !== 'string') return undefined;
  return { appId: raw.appId, styleId: raw.styleId };
}

export async function PUT(req: Request) {
  if (!isTrustedResponseStyleMutation(req)) {
    return NextResponse.json({ error: 'Response-style changes must come from Cortex.' }, { status: 403 });
  }
  const body = await req.json().catch(() => null);
  const style = requestedStyle(body?.style);
  if (style === undefined) {
    return NextResponse.json({ error: 'style must be an installed { appId, styleId } reference or null' }, { status: 400 });
  }
  if (style && !findInstalledResponseStyle(style)) {
    return NextResponse.json({ error: 'The requested response style is not installed.', code: 'response_style_unavailable' }, { status: 409 });
  }
  setDefaultResponseStyle(style);
  return NextResponse.json(payload(), { headers: { 'Cache-Control': 'no-store' } });
}
