import { NextResponse } from 'next/server';
import { chatGptInlineWidgets } from '@/lib/web-artifacts/chatgpt-widgets';
import { buildSourceIndex, enrichChatGptContent } from '@/lib/chatgpt-markup/enrich';
import { stripBrowserMemory } from '@/lib/browser-memory';
import { codexGet, codexSendStream, isCodexLockedChatError, type CodexAttachment } from '@/lib/codex-web';
import { codexLockedAccess, LockedChatsError, lockedChatsErrorResponse, lockedChatsPinFromRequest } from '@/lib/codex-locked-chats';
import { chatGptPartText } from '@/lib/chatgpt-markup/part-text';
import type { ChatMessage, MessageImage, MessageSchedule } from '@/lib/types';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

// When the model cites an attached file it wraps the citation in private-use
// sentinels (U+E200 … filecite … U+E201) that ChatGPT's web UI renders as source
// chips. Our transcript is plain text, so strip the whole span.
function stripCitations(text: string): string {
  return text.replace(/\uE200.*?\uE201/gs, '');
}

// Pull the visible string parts out of a message's content. ChatGPT parts are
// usually plain strings; multimodal turns mix in objects (image pointers etc.)
// which are handled separately by partsToImages.
function partsToText(content: any): string {
  const parts = content?.parts;
  if (!Array.isArray(parts)) return '';
  return stripCitations(parts.map(chatGptPartText).join(''));
}

// A ChatGPT file id, e.g. file_<hex> or file-<hex> — the shape the image proxy
// route accepts.
const FILE_ID_RE = /^file[-_][A-Za-z0-9]+$/;

// Extract attached images from a multimodal message. They arrive as
// image_asset_pointer parts whose asset_pointer is "file-service://<file_id>"
// (or "sediment://..."); we point the <img> at the authed proxy by file id.
// metadata.attachments carries the original filenames, matched here by id.
function partsToImages(content: any, metadata: any): MessageImage[] {
  const parts = content?.parts;
  if (!Array.isArray(parts)) return [];

  const nameById = new Map<string, string>();
  for (const a of metadata?.attachments || []) {
    if (a?.id && a?.name) nameById.set(String(a.id), String(a.name));
  }

  const images: MessageImage[] = [];
  for (const p of parts) {
    if (!p || typeof p !== 'object' || p.content_type !== 'image_asset_pointer') continue;
    const pointer = String(p.asset_pointer || '');
    const fileId = pointer.replace(/^[a-z-]+:\/\//, '');
    if (!FILE_ID_RE.test(fileId)) continue;
    images.push({ name: nameById.get(fileId) || 'image', url: `/api/codex/file/${fileId}` });
  }
  return images;
}

// The model's reasoning ("thoughts") arrives either as {summary, content}
// objects or as plain string parts depending on the model.
function thoughtsToText(content: any): string {
  if (Array.isArray(content?.thoughts)) {
    return content.thoughts
      .map((t: any) => [t?.summary, t?.content].filter(Boolean).join('\n'))
      .filter(Boolean)
      .join('\n\n')
      .trim();
  }
  return partsToText(content).trim();
}

// A scheduled task ("automation") lands in the mapping as a tool message whose
// author.name is a per-conversation namespace ending in `.create`/`.update`
// (e.g. "de1d73e.create"); its content is JSON wrapping a `jawbone` object with
// the task's id, title, prompt, schedule (iCal), and enabled flag. We surface it
// as a chip on the transcript rather than a raw tool blob. Match on the payload
// shape (a jawbone object with an id) so the dynamic namespace never matters.
function scheduleFromTool(m: any): MessageSchedule | null {
  const role = m?.author?.role;
  if (role !== 'tool') return null;
  const raw = m?.content?.parts;
  if (!Array.isArray(raw) || typeof raw[0] !== 'string') return null;

  let parsed: any;
  try {
    parsed = JSON.parse(raw[0]);
  } catch {
    return null;
  }
  const jb = parsed?.jawbone;
  if (!jb || typeof jb !== 'object' || typeof jb.id !== 'string') return null;

  return {
    id: jb.id,
    owner: 'chatgpt',
    title: typeof jb.title === 'string' ? jb.title : 'Scheduled task',
    prompt: typeof jb.prompt === 'string' ? jb.prompt : '',
    schedule: typeof jb.schedule === 'string' ? jb.schedule : '',
    timingMode: typeof jb.timing_mode === 'string' ? jb.timing_mode : undefined,
    timezone: typeof jb.default_timezone === 'string' ? jb.default_timezone : undefined,
    isEnabled: jb.is_enabled !== false,
    lastRunTime: typeof jb.last_run_time === 'string' ? jb.last_run_time : null,
  };
}

function isoTime(createTime: unknown): string | undefined {
  // ChatGPT create_time is epoch seconds (float). new Date() expects ms.
  return typeof createTime === 'number' ? new Date(createTime * 1000).toISOString() : undefined;
}

export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const inlineWidgets = new URL(req.url).searchParams.get('inlineWidgets') === '1';

  try {
    // A chat opened from Locked chats carries the account PIN; ordinary chats don't.
    const pin = lockedChatsPinFromRequest(req);
    const access = pin ? await codexLockedAccess(pin) : null;
    const data = await codexGet(`/backend-api/conversation/${id}`, access ? { headers: access.headers } : {});
    const mapping = data?.mapping || {};

    // Reconstruct the active thread by walking parent links from the current
    // leaf back to the root, then reversing into chronological order. (The
    // mapping is a tree because edited turns fork it; current_node is the leaf
    // of the branch actually shown in ChatGPT.)
    const order: string[] = [];
    let nodeId: string | undefined = data?.current_node;
    const guard = new Set<string>();
    while (nodeId && mapping[nodeId] && !guard.has(nodeId)) {
      guard.add(nodeId);
      order.push(nodeId);
      nodeId = mapping[nodeId].parent;
    }
    order.reverse();

    const sourceIndex = buildSourceIndex(mapping);
    const messages: ChatMessage[] = [];
    let pendingThinking = '';
    // The scheduled-task chip is created by a tool node that runs *before* the
    // assistant's confirming text ("Done — I'll check…"), but ChatGPT renders
    // the chip under that text. Buffer the schedule and attach it to the next
    // assistant message so placement matches; flush it as its own row if the
    // turn ends without one. Indexed by jawbone id so a later re-emit
    // (`.update`) moves the single chip rather than duplicating it.
    let pendingSchedule: MessageSchedule | null = null;
    const scheduleIndexById = new Map<string, number>();

    // Attach the buffered schedule to a just-pushed assistant message, or, when
    // forced (turn boundary), emit it as a standalone assistant row.
    const placeSchedule = (targetIndex: number | null) => {
      if (!pendingSchedule) return;
      const schedule = pendingSchedule;
      pendingSchedule = null;
      const prior = scheduleIndexById.get(schedule.id);
      if (prior !== undefined) messages[prior].schedule = undefined; // move, don't duplicate
      if (targetIndex !== null) {
        messages[targetIndex].schedule = schedule;
        scheduleIndexById.set(schedule.id, targetIndex);
      } else {
        scheduleIndexById.set(schedule.id, messages.length);
        messages.push({ role: 'assistant', text: '', schedule, timestamp: schedule.lastRunTime ?? undefined });
      }
    };

    for (const nid of order) {
      const m = mapping[nid]?.message;
      if (!m) continue;
      if (m.metadata?.is_visually_hidden_from_conversation) continue;

      const role = m.author?.role;
      const contentType = m.content?.content_type;
      const images = partsToImages(m.content, m.metadata);

      // A scheduled task ("automation") is a tool message; buffer it so the chip
      // can ride on the assistant's confirmation rather than dropping it here.
      const schedule = scheduleFromTool(m);
      if (schedule) {
        pendingSchedule = schedule;
        continue;
      }

      // Reasoning precedes the assistant's answer in its own node; buffer it so
      // it can be folded into the next assistant text bubble as a disclosure.
      if (role === 'assistant' && contentType === 'thoughts') {
        const t = thoughtsToText(m.content);
        if (t) pendingThinking = pendingThinking ? `${pendingThinking}\n\n${t}` : t;
        continue;
      }

      // ChatGPT image generation stores the generated asset on a tool message,
      // not the final assistant text node. Surface it as an assistant image.
      if (role === 'tool' && images.length) {
        // Marked generated, so the transcript shows them as the turn's result instead of folding them into its activity.
        const generated = typeof m.metadata?.image_gen_group_id === 'string' || typeof m.metadata?.image_gen_title === 'string';
        messages.push({
          role: 'assistant',
          text: typeof m.metadata?.image_gen_title === 'string' ? m.metadata.image_gen_title : '',
          images: generated ? images.map(image => ({ ...image, generated: true })) : images,
          timestamp: isoTime(m.create_time),
        });
        placeSchedule(messages.length - 1);
        continue;
      }

      if (role !== 'user' && role !== 'assistant') continue;
      if (contentType !== 'text' && contentType !== 'multimodal_text' && !images.length) continue;

      const content = role === 'assistant' ? enrichChatGptContent(m.content, m.metadata, sourceIndex) : m.content;
      const inline = inlineWidgets && role === 'assistant' ? chatGptInlineWidgets(content, m.metadata, String(m.id || nid)) : undefined;
      const text = stripBrowserMemory(inline?.text ?? partsToText(content));
      const webArtifact = inline?.artifact;
      const thinking = role === 'assistant' ? pendingThinking : '';
      pendingThinking = '';
      if (!text && !thinking && !images.length && !webArtifact) continue;

      // A pending chip belongs to the assistant turn that created it; if the
      // next message is the user's, flush it as its own row first so it doesn't
      // leak onto the following turn.
      if (role === 'user') placeSchedule(null);

      messages.push({
        role,
        text,
        ...(webArtifact ? { webArtifact } : {}),
        images: images.length ? images : undefined,
        thinking: thinking || undefined,
        timestamp: isoTime(m.create_time),
      });

      if (role === 'assistant') placeSchedule(messages.length - 1);
    }

    // Turn ended with a chip still buffered (no confirming assistant text).
    placeSchedule(null);

    // The jawbone snapshot embedded in the transcript is frozen at creation
    // time — editing the recurrence or pausing/resuming later doesn't rewrite
    // it. Overlay the current recurrence, enabled state, last run, and next run
    // from the live automations list so the chip reflects reality rather than a
    // stale snapshot. Best-effort: a failure here leaves the snapshot in place.
    if (scheduleIndexById.size) {
      try {
        const live = await codexGet('/backend-api/automations?limit=100');
        const byId = new Map<string, any>();
        for (const item of Array.isArray(live?.items) ? live.items : []) {
          if (item?.id) byId.set(String(item.id), item);
        }
        for (const [jawboneId, index] of scheduleIndexById) {
          const item = byId.get(jawboneId);
          const schedule = messages[index].schedule;
          if (!item || !schedule) continue;
          if (typeof item.schedule === 'string' && item.schedule) schedule.schedule = item.schedule;
          if (typeof item.default_timezone === 'string') schedule.timezone = item.default_timezone;
          if (typeof item.prompt === 'string') schedule.prompt = item.prompt;
          if (typeof item.title === 'string' && item.title) schedule.title = item.title;
          schedule.isEnabled = item.is_enabled !== false;
          if (typeof item.last_run_time === 'string') schedule.lastRunTime = item.last_run_time;
          const next = Array.isArray(item.next_run_times) ? item.next_run_times[0] : undefined;
          if (typeof next === 'string') schedule.nextRunTime = next;
        }
      } catch {
        // Keep the snapshot values; the chip still renders, just possibly stale.
      }
    }

    return NextResponse.json({ title: data?.title || 'Untitled', messages });
  } catch (e: any) {
    if (isCodexLockedChatError(e)) {
      return NextResponse.json({ error: e.message, code: 'locked_chat' }, { status: 423 });
    }
    if (e instanceof LockedChatsError) {
      const { status, body } = lockedChatsErrorResponse(e);
      return NextResponse.json({ error: body.error.message, code: body.error.code }, { status });
    }
    return NextResponse.json({ error: e.message }, { status: 500 });
  }
}

// Send a message to this conversation via the Android app backend
// (android.chat.openai.com) — that host isn't behind Cloudflare Turnstile, so a
// plain authed HTTP call works with no browser. Attachments (if any) were
// already uploaded via /api/codex/upload and are passed here by file_id.
//
// The turn streams back as newline-delimited JSON so the reply renders
// token-by-token, mirroring the local-CLI send:
//   {"type":"delta","text":"…"}                       — repeated as it writes
//   {"type":"done","reply":"…","conversation_id":"…"} — final clean text
//   {"type":"error","error":"…"}                      — failure mid-stream
export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const body = await req.json().catch(() => ({}));
  const message = (body.message as string | undefined)?.trim() ?? '';
  const attachments = Array.isArray(body.attachments) ? (body.attachments as CodexAttachment[]) : [];
  if (!message && !attachments.length) {
    return NextResponse.json({ error: 'Empty message' }, { status: 400 });
  }

  let locked: { projectId: string; pin: string } | undefined;
  try {
    const pin = lockedChatsPinFromRequest(req);
    if (pin) locked = await codexLockedAccess(pin);
  } catch (e) {
    const { status, body } = lockedChatsErrorResponse(e);
    return NextResponse.json({ error: body.error.message, code: body.error.code }, { status });
  }

  const encoder = new TextEncoder();
  const stream = new ReadableStream({
    async start(controller) {
      const send = (obj: unknown) => controller.enqueue(encoder.encode(JSON.stringify(obj) + '\n'));
      try {
        await codexSendStream(id, message, attachments, (ev) => send(ev), locked);
      } catch (e: any) {
        // Headers are already sent (status 200) once streaming starts, so report
        // the failure in-band as a final event rather than an HTTP error.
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
