import { NextResponse } from 'next/server';
import { normalizeEngineKind } from '@/lib/engines';
import type { EngineKind } from '@/lib/engines/types';
import { isTrustedMetaModelApiRequest } from '@/lib/meta-model-api/request-security';
import { SessionSideChatError } from './service';

/** Providers whose side chat spends quota through a Cortex-held credential. */
const TRUSTED_ORIGIN_REQUIRED: Record<EngineKind, boolean> = {
  claude: false, codex: false, meta: true, local: false, antigravity: false, grok: false, kimi: false,
};

/** Shared request parsing and error responses for the side chat routes. */
export async function readSideChatBody(req: Request): Promise<{ provider: EngineKind; body: Record<string, unknown> }> {
  const body = await req.json().catch(() => null);
  if (!body || typeof body !== 'object') throw new SessionSideChatError('invalid', 'A JSON body is required.');
  const provider = normalizeEngineKind((body as { provider?: string }).provider);
  if (!provider) throw new SessionSideChatError('invalid', 'A valid local provider is required.');
  if (TRUSTED_ORIGIN_REQUIRED[provider] && !isTrustedMetaModelApiRequest(req)) {
    throw Object.assign(new Error('Side chats for this provider must be started from Cortex.'), { status: 403, code: 'meta_request_forbidden' });
  }
  return { provider, body: body as Record<string, unknown> };
}

export function sideChatIdFrom(body: Record<string, unknown>): string {
  const value = body.sideChatId;
  if (typeof value !== 'string' || !value) throw new SessionSideChatError('invalid', 'sideChatId is required.');
  return value;
}

export function sideChatErrorResponse(error: unknown, fallback: string): NextResponse {
  const status = typeof (error as { status?: unknown })?.status === 'number' ? (error as { status: number }).status : 500;
  const code = error instanceof SessionSideChatError ? error.code : (error as { code?: unknown })?.code;
  return NextResponse.json(
    { error: error instanceof Error ? error.message : fallback, ...(typeof code === 'string' ? { code } : {}) },
    { status },
  );
}
