import crypto from 'crypto';
import { NextResponse } from 'next/server';
import { loadCompCrmConfig } from '@/lib/comp-crm/config';
import { AiTraderInferenceError } from '@/lib/ai-trader-inference/errors';
import {
  openAiCompletionBody,
  openAiCompletionStream,
  parseCompCrmChatRequest,
  runCompCrmChat,
} from '@/lib/comp-crm/llm';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
const MAX_BODY_BYTES = 1_000_000;

function loopbackRequest(request: Request): boolean {
  let urlHost = '';
  try {
    urlHost = new URL(request.url).hostname.replace(/^\[|\]$/g, '').toLowerCase();
  } catch {
    return false;
  }
  const authority = (value: string | null): string | null => {
    if (!value) return null;
    try {
      const parsed = new URL(`http://${value}`);
      const hostname = parsed.hostname.replace(/^\[|\]$/g, '').toLowerCase();
      return ['localhost', '::1'].includes(hostname) || hostname.startsWith('127.')
        ? `${hostname}|${parsed.port}`
        : null;
    } catch { return null; }
  };
  const rawAuthority = authority(request.headers.get('host'));
  const forwardedHost = request.headers.get('x-forwarded-host');
  const forwardedAuthority = forwardedHost ? authority(forwardedHost) : rawAuthority;
  const forwarded = request.headers.get('x-forwarded-for')?.split(',')[0]?.trim();
  const loopback = (value: string | undefined) => !value || value === 'localhost' || value === '::1' || value.startsWith('127.');
  return loopback(urlHost) && loopback(forwarded) && !!rawAuthority && forwardedAuthority === rawAuthority;
}

function authorized(request: Request): boolean {
  try {
    if (!loopbackRequest(request)) return false;
    const expected = Buffer.from(`Bearer ${loadCompCrmConfig().cortexLlmToken}`);
    const actual = Buffer.from(request.headers.get('authorization') || '');
    return actual.length === expected.length && crypto.timingSafeEqual(actual, expected);
  } catch { return false; }
}

async function boundedBody(request: Request): Promise<string> {
  const reader = request.body?.getReader();
  if (!reader) return '';
  const decoder = new TextDecoder();
  let size = 0;
  let text = '';
  while (true) {
    const chunk = await reader.read();
    if (chunk.done) break;
    size += chunk.value.byteLength;
    if (size > MAX_BODY_BYTES) {
      await reader.cancel().catch(() => undefined);
      throw new Error('CRM LLM request is too large.');
    }
    text += decoder.decode(chunk.value, { stream: true });
  }
  return text + decoder.decode();
}

function openAiError(message: string, type: string, code: string, status: number, headers?: HeadersInit) {
  return NextResponse.json({ error: { message, type, code } }, { status, headers });
}

export async function POST(request: Request) {
  if (!authorized(request)) return openAiError('Unauthorized', 'authentication_error', 'crm_llm_unauthorized', 401);
  let parsed: ReturnType<typeof parseCompCrmChatRequest>;
  try {
    if (!/^application\/json(?:;|$)/i.test(request.headers.get('content-type') || '')) throw new Error('Content-Type must be application/json.');
    const declared = Number(request.headers.get('content-length') || 0);
    if (Number.isFinite(declared) && declared > MAX_BODY_BYTES) throw new Error('CRM LLM request is too large.');
    parsed = parseCompCrmChatRequest(await boundedBody(request));
  } catch (cause) {
    const message = cause instanceof Error ? cause.message : 'Invalid CRM LLM request.';
    return openAiError(message, 'invalid_request_error', 'crm_llm_invalid_request', 400);
  }
  try {
    const result = await runCompCrmChat(parsed, request.signal);
    const id = `chatcmpl_${crypto.randomBytes(12).toString('hex')}`;
    if (parsed.stream) {
      return new Response(openAiCompletionStream(parsed, result, id), {
        headers: { 'content-type': 'text/event-stream; charset=utf-8', 'cache-control': 'no-cache, no-transform', connection: 'keep-alive' },
      });
    }
    return NextResponse.json(openAiCompletionBody(parsed, result, id));
  } catch (cause) {
    const message = cause instanceof Error ? cause.message : 'CRM LLM request failed.';
    const code = (cause as Error & { code?: string })?.code || (cause instanceof AiTraderInferenceError ? `crm_llm_${cause.kind}` : 'crm_llm_provider_error');
    if (code === 'crm_llm_busy') return openAiError(message, 'rate_limit_error', code, 429, { 'retry-after': '2' });
    if (code === 'crm_llm_timeout') return openAiError(message, 'provider_error', code, 504);
    if (code === 'crm_llm_cancelled') return openAiError(message, 'request_cancelled', code, 499);
    return openAiError(message, 'provider_error', code, 502);
  }
}
