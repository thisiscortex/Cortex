import { randomUUID } from 'crypto';
import { NextResponse } from 'next/server';
import { stripBrowserMemory } from '@/lib/browser-memory';
import {
  getCookies,
  claudeGet,
  claudeCompleteStream,
  claudeLoginRequiredPayload,
  isClaudeLoginRequiredError,
} from '@/lib/claude';
import type { ChatMessage } from '@/lib/types';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;

  try {
    const cookies = await getCookies();
    const orgId = cookies.lastActiveOrg;
    if (!orgId) {
      return NextResponse.json(claudeLoginRequiredPayload(), { status: 401 });
    }

    // `messages` mode returns separated content blocks (thinking vs text); raw
    // mode merges them into one `text` field, which would render the model's
    // reasoning inline instead of in a collapsible disclosure.
    const data = await claudeGet(
      `/api/organizations/${orgId}/chat_conversations/${id}?rendering_mode=messages`,
    );
    if (data?.error) {
      const status = isClaudeLoginRequiredError(data) ? 401 : 500;
      const payload = status === 401 ? claudeLoginRequiredPayload() : { error: data.error };
      return NextResponse.json(payload, { status });
    }
    const messages: ChatMessage[] = (data.chat_messages || [])
      .map((m: any): ChatMessage => {
        // Image attachments live in `files`; expose them via the proxy route so
        // the browser can render them (the claude.ai URLs need auth cookies).
        const images = (m.files || [])
          .filter((f: any) => f.file_kind === 'image' && f.file_uuid)
          .map((f: any) => ({
            name: f.file_name || 'image',
            url: `/api/claude/file/${f.file_uuid}`,
          }));
        const blocks: any[] = Array.isArray(m.content) ? m.content : [];
        const text = stripBrowserMemory(
          blocks.filter((c) => c.type === 'text').map((c) => c.text).join('')
            || (blocks.length ? '' : m.text || ''),
        );
        const thinking = blocks
          .filter((c) => c.type === 'thinking')
          .map((c) => c.thinking || '')
          .join('')
          .trim();
        return {
          role: m.sender === 'human' ? 'user' : 'assistant',
          text,
          thinking: thinking || undefined,
          images: images.length ? images : undefined,
          timestamp: m.created_at,
        };
      })
      .filter((m: ChatMessage) => m.text || m.images?.length || m.thinking);

    return NextResponse.json({ title: data.name || 'Untitled', messages });
  } catch (e: any) {
    if (isClaudeLoginRequiredError(e)) {
      return NextResponse.json(claudeLoginRequiredPayload(), { status: 401 });
    }
    return NextResponse.json({ error: e.message }, { status: 500 });
  }
}

export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const body = await req.json().catch(() => ({}));
  const message = (body.message as string | undefined)?.trim() ?? '';
  const files = Array.isArray(body.files)
    ? (body.files as unknown[]).filter((f): f is string => typeof f === 'string')
    : [];

  if (!message && !files.length) {
    return NextResponse.json({ error: 'Empty message' }, { status: 400 });
  }

  // Resolve the thread context up front so an auth/lookup failure is a clean
  // HTTP error before any streaming starts.
  let orgId: string;
  let parentUuid: string;
  let model: string;
  let cookies: Awaited<ReturnType<typeof getCookies>>;
  try {
    cookies = await getCookies();
    orgId = cookies.lastActiveOrg ?? '';
    if (!orgId) {
      return NextResponse.json(claudeLoginRequiredPayload(), { status: 401 });
    }
    // Fetch the conversation to find the last message UUID (required as parent).
    const data = await claudeGet(
      `/api/organizations/${orgId}/chat_conversations/${id}?rendering_mode=raw`,
    );
    if (data?.error) {
      const status = isClaudeLoginRequiredError(data) ? 401 : 500;
      const payload = status === 401 ? claudeLoginRequiredPayload() : { error: data.error };
      return NextResponse.json(payload, { status });
    }
    const chatMessages: any[] = data.chat_messages || [];
    const lastMsg = chatMessages[chatMessages.length - 1];
    parentUuid = lastMsg?.uuid ?? '00000000-0000-0000-0000-000000000000';
    model = data.model ?? 'claude-fable-5';
  } catch (e: any) {
    if (isClaudeLoginRequiredError(e)) {
      return NextResponse.json(claudeLoginRequiredPayload(), { status: 401 });
    }
    return NextResponse.json({ error: e.message }, { status: 500 });
  }

  const timezone = Intl.DateTimeFormat().resolvedOptions().timeZone;

  // Stream the completion as newline-delimited JSON so the reply renders
  // token-by-token, mirroring the local-CLI and ChatGPT sends:
  //   {"type":"delta","text":"…"}   — repeated as the model writes
  //   {"type":"done","text":"…"}    — the full reply
  //   {"type":"error","error":"…"}  — failure mid-stream
  const encoder = new TextEncoder();
  const stream = new ReadableStream({
    async start(controller) {
      const send = (obj: unknown) => controller.enqueue(encoder.encode(JSON.stringify(obj) + '\n'));
      try {
        await claudeCompleteStream(
          {
            orgId,
            convId: id,
            parentUuid,
            humanUuid: randomUUID(),
            asstUuid: randomUUID(),
            prompt: message,
            model,
            timezone,
            files,
            cookies,
          },
          (ev) => send(ev),
        );
      } catch (e: any) {
        send({ type: 'error', error: e?.message || 'Send failed' });
      } finally {
        controller.close();
      }
    },
  });

  return new Response(stream, {
    headers: {
      'Content-Type': 'application/x-ndjson; charset=utf-8',
      'Cache-Control': 'no-cache, no-transform',
    },
  });
}
