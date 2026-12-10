import { randomUUID } from 'crypto';
import { NextResponse } from 'next/server';
import {
  getCookies,
  claudeGet,
  claudeSearchConversations,
  claudePost,
  claudeComplete,
  claudeLoginRequiredPayload,
  isClaudeLoginRequiredError,
} from '@/lib/claude';
import type { ClaudeConversationSummary } from '@/lib/types';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

// The root parent UUID claude.ai expects for the first turn of a conversation.
const ROOT_PARENT_UUID = '00000000-0000-0000-0000-000000000000';
// Fallback only — a new conversation inherits the model of the account's most
// recent chat (see resolveDefaultModel), since a hardcoded model may be
// unavailable on a given plan (e.g. Fable 5 → model_not_available).
const FALLBACK_MODEL = 'claude-opus-4-8';

// Resolve a model the account can actually use by reading its most recent
// conversation. The /models endpoint is permission-gated, so derive it instead.
async function resolveDefaultModel(orgId: string): Promise<string> {
  try {
    const recent = await claudeGet(
      `/api/organizations/${orgId}/chat_conversations_v2?limit=1&starred=false&consistency=eventual`,
    );
    const list = Array.isArray(recent) ? recent : recent.data || recent.conversations || [];
    const recentId = list[0]?.uuid;
    if (recentId) {
      const detail = await claudeGet(
        `/api/organizations/${orgId}/chat_conversations/${recentId}?rendering_mode=raw`,
      );
      if (typeof detail?.model === 'string' && detail.model) return detail.model;
    }
  } catch {
    // fall through to the fallback
  }
  return FALLBACK_MODEL;
}

export async function GET(req: Request) {
  try {
    const cookies = await getCookies();
    const orgId = cookies.lastActiveOrg;
    if (!orgId) {
      return NextResponse.json(claudeLoginRequiredPayload(), { status: 401 });
    }

    const query = new URL(req.url).searchParams.get('query')?.trim() || '';
    if (query) {
      if (query.length > 200) return NextResponse.json({ error: 'Search query is too long' }, { status: 400 });
      return NextResponse.json(await claudeSearchConversations(orgId, query));
    }

    const data = await claudeGet(
      `/api/organizations/${orgId}/chat_conversations_v2?limit=50&starred=false&consistency=eventual`,
    );
    if (data?.error) {
      const status = isClaudeLoginRequiredError(data) ? 401 : 500;
      const payload = status === 401 ? claudeLoginRequiredPayload() : { error: data.error };
      return NextResponse.json(payload, { status });
    }
    const list = Array.isArray(data) ? data : data.data || data.conversations || [];
    const summaries: ClaudeConversationSummary[] = list.map((c: any) => ({
      id: c.uuid,
      name: c.name || 'Untitled',
      updatedAt: c.updated_at,
      createdAt: c.created_at,
    }));
    return NextResponse.json(summaries);
  } catch (e: any) {
    if (isClaudeLoginRequiredError(e)) {
      return NextResponse.json(claudeLoginRequiredPayload(), { status: 401 });
    }
    return NextResponse.json({ error: e.message }, { status: 500 });
  }
}

/**
 * Start a brand-new Claude.ai conversation: create an empty chat, then send the
 * first message so it appears in the sidebar with content. A first message is
 * required because an empty conversation has nothing to render. Returns the new
 * conversation id; claude.ai auto-generates the title from the first turn.
 */
export async function POST(req: Request) {
  const body = await req.json().catch(() => ({}));
  const message = (body.message as string | undefined)?.trim();
  // Claude.ai file UUIDs (from /api/claude/upload) to attach to the first turn.
  const files = Array.isArray(body.files)
    ? (body.files as unknown[]).filter((f): f is string => typeof f === 'string')
    : [];

  if (!message) {
    return NextResponse.json({ error: 'A first message is required' }, { status: 400 });
  }

  try {
    const cookies = await getCookies();
    const orgId = cookies.lastActiveOrg;
    if (!orgId) {
      return NextResponse.json(claudeLoginRequiredPayload(), { status: 401 });
    }

    const model = await resolveDefaultModel(orgId);

    const convId = randomUUID();
    await claudePost(`/api/organizations/${orgId}/chat_conversations`, {
      uuid: convId,
      name: '',
    });

    const reply = await claudeComplete({
      orgId,
      convId,
      parentUuid: ROOT_PARENT_UUID,
      humanUuid: randomUUID(),
      asstUuid: randomUUID(),
      prompt: message,
      model,
      timezone: Intl.DateTimeFormat().resolvedOptions().timeZone,
      files,
      cookies,
    });

    return NextResponse.json({ id: convId, reply });
  } catch (e: any) {
    if (isClaudeLoginRequiredError(e)) {
      return NextResponse.json(claudeLoginRequiredPayload(), { status: 401 });
    }
    return NextResponse.json({ error: e.message }, { status: 500 });
  }
}
