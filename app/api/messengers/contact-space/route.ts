import { NextResponse } from 'next/server';
import { ContactError } from '@/lib/messengers/contacts';
import {
  PERSONA_MAX_CHARS,
  contactDir,
  isContactKey,
  knowledgeDir,
  listContacts,
  openFolder,
  prepareContact,
  writeContactPersona,
  type MessengerPlatform,
} from '@/lib/messengers/contact-space';
import { getWhatsAppAccount, LEGACY_WHATSAPP_ACCOUNT_ID, type WhatsAppProvider } from '@/lib/messengers/whatsapp-accounts';
import {
  findWhatsAppConversationOwner,
  listWhatsAppConversationCandidates,
  selectWhatsAppConversation,
  WhatsAppConversationSelectionError,
} from '@/lib/messengers/whatsapp-conversations';
import { isWhatsAppContactBusy } from '@/lib/bot-manager';
import { listActiveAutoReplyProviders } from '@/lib/messengers/auto-reply-default';
import { isWhatsAppAgentProvider, whatsappAgentProviderLabel } from '@/lib/messengers/providers';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

function sameOrigin(req: Request): boolean {
  const origin = req.headers.get('origin');
  if (!origin) return true;
  try { return new URL(origin).host === req.headers.get('host'); } catch { return false; }
}

function platformOf(value: unknown): MessengerPlatform | null {
  return value === 'whatsapp' || value === 'telegram' ? value : null;
}

const bad = (error: string, status = 400) => NextResponse.json({ error }, { status });

/**
 * The auto-reply folders of one messenger: `GET ?platform=` lists the contacts
 * with their own persona, `PATCH { platform, key, persona }` sets or clears a
 * contact's persona, `POST { platform, target }` opens the shared knowledge
 * folder (`target: "knowledge"`) or a contact's folder (`target: <key>`) in the
 * file manager, and `PUT { platform, contact }` creates a contact's folder
 * ahead of time from a phone number (WhatsApp) or a Telegram @username, phone
 * or user id, looked up through the running Telegram worker when possible.
 * Paths are derived here; none is accepted.
 */
export async function GET(req: Request) {
  if (!sameOrigin(req)) return bad('Cross-origin requests are not accepted.', 403);
  const url = new URL(req.url);
  const platform = platformOf(url.searchParams.get('platform'));
  if (!platform) return bad('platform must be "whatsapp" or "telegram"');
  const accountId = platform === 'whatsapp'
    ? url.searchParams.get('accountId') || LEGACY_WHATSAPP_ACCOUNT_ID
    : LEGACY_WHATSAPP_ACCOUNT_ID;
  try {
    if (platform === 'whatsapp') getWhatsAppAccount(accountId);
    const sessionId = url.searchParams.get('sessionId');
    const provider = url.searchParams.get('provider');
    if (platform === 'whatsapp' && url.searchParams.get('view') === 'conversations') {
      const key = url.searchParams.get('key');
      if (!key || !isContactKey('whatsapp', key, accountId)) return bad('key must be a contact the bot has talked to');
      if (provider && !isWhatsAppAgentProvider(provider)) return bad('provider is unavailable for WhatsApp');
      return NextResponse.json({ conversations: listWhatsAppConversationCandidates({
        accountId, key, ...(isWhatsAppAgentProvider(provider) ? { provider } : {}),
      }) }, { headers: { 'Cache-Control': 'no-store' } });
    }
    if (platform === 'whatsapp' && sessionId) {
      if (!isWhatsAppAgentProvider(provider)) return bad('provider is unavailable for WhatsApp');
      return NextResponse.json(
        { conversation: findWhatsAppConversationOwner({ provider, sessionId }) },
        { headers: { 'Cache-Control': 'no-store' } },
      );
    }
    return NextResponse.json({ contacts: listContacts(platform, accountId) }, { headers: { 'Cache-Control': 'no-store' } });
  } catch (error) {
    return bad(error instanceof Error ? error.message : 'Could not read contacts.', 400);
  }
}

async function readBody(req: Request): Promise<Record<string, unknown> | null> {
  try {
    const body = await req.json();
    return body && typeof body === 'object' && !Array.isArray(body) ? body : null;
  } catch {
    return null;
  }
}

export async function PATCH(req: Request) {
  if (!sameOrigin(req)) return bad('Cross-origin requests are not accepted.', 403);
  const body = await readBody(req);
  const platform = platformOf(body?.platform);
  if (!body || !platform) return bad('platform must be "whatsapp" or "telegram"');
  const accountId = platform === 'whatsapp' && typeof body.accountId === 'string'
    ? body.accountId : LEGACY_WHATSAPP_ACCOUNT_ID;
  try { if (platform === 'whatsapp') getWhatsAppAccount(accountId); } catch (error) {
    return bad(error instanceof Error ? error.message : 'Invalid WhatsApp account.');
  }
  if (!isContactKey(platform, body.key, accountId)) return bad('key must be a contact the bot has talked to');
  if (platform === 'whatsapp' && (body.action === 'select_conversation' || body.action === 'new_conversation')) {
    const allowed = body.action === 'select_conversation'
      ? new Set(['platform', 'accountId', 'key', 'action', 'provider', 'sessionId', 'expectedSessionId'])
      : new Set(['platform', 'accountId', 'key', 'action', 'provider']);
    if (Object.keys(body).some((key) => !allowed.has(key))) return bad('Conversation changes cannot be combined with another update.');
    if (!isWhatsAppAgentProvider(body.provider)) return bad('provider is unavailable for WhatsApp');
    if (!(await listActiveAutoReplyProviders()).includes(body.provider)) {
      return bad(`${whatsappAgentProviderLabel(body.provider)} is not signed in.`, 409);
    }
    if (body.action === 'select_conversation' && (typeof body.sessionId !== 'string' || !body.sessionId)) {
      return bad('sessionId is required');
    }
    if (body.action === 'select_conversation' && body.expectedSessionId !== undefined
      && body.expectedSessionId !== null
      && (typeof body.expectedSessionId !== 'string' || body.expectedSessionId.length > 256)) return bad('expectedSessionId is invalid');
    if (isWhatsAppContactBusy(accountId, body.key as string)) {
      return bad('This contact is replying now. Try again when it finishes.', 409);
    }
    try {
      const mapping = selectWhatsAppConversation({
        accountId,
        key: body.key as string,
        provider: body.provider as WhatsAppProvider,
        sessionId: body.action === 'new_conversation' ? null : body.sessionId as string,
        ...(body.action === 'select_conversation' && body.expectedSessionId !== undefined
          ? { expectedSessionId: body.expectedSessionId as string | null } : {}),
      });
      return NextResponse.json({ ok: true, mapping });
    } catch (error) {
      if (error instanceof WhatsAppConversationSelectionError) return bad(error.code, 409);
      return bad(error instanceof Error ? error.message : 'Could not change the conversation.', 400);
    }
  }
  if (typeof body.persona !== 'string' || body.persona.length > PERSONA_MAX_CHARS) {
    return bad(`persona must be text of at most ${PERSONA_MAX_CHARS} characters`);
  }
  writeContactPersona(platform, body.key, body.persona, accountId);
  return NextResponse.json({ ok: true });
}

export async function POST(req: Request) {
  if (!sameOrigin(req)) return bad('Cross-origin requests are not accepted.', 403);
  const body = await readBody(req);
  const platform = platformOf(body?.platform);
  if (!body || !platform) return bad('platform must be "whatsapp" or "telegram"');
  const accountId = platform === 'whatsapp' && typeof body.accountId === 'string'
    ? body.accountId : LEGACY_WHATSAPP_ACCOUNT_ID;
  try { if (platform === 'whatsapp') getWhatsAppAccount(accountId); } catch (error) {
    return bad(error instanceof Error ? error.message : 'Invalid WhatsApp account.');
  }
  if (body.target === 'knowledge') {
    openFolder(knowledgeDir(platform, accountId));
  } else if (isContactKey(platform, body.target, accountId)) {
    openFolder(contactDir(platform, body.target, undefined, accountId));
  } else {
    return bad('target must be "knowledge" or a contact key');
  }
  return NextResponse.json({ ok: true });
}

export async function PUT(req: Request) {
  if (!sameOrigin(req)) return bad('Cross-origin requests are not accepted.', 403);
  const body = await readBody(req);
  const platform = platformOf(body?.platform);
  if (!body || !platform) return bad('platform must be "whatsapp" or "telegram"');
  const accountId = platform === 'whatsapp' && typeof body.accountId === 'string'
    ? body.accountId : LEGACY_WHATSAPP_ACCOUNT_ID;
  try {
    if (platform === 'whatsapp') getWhatsAppAccount(accountId);
    const resolve = platform === 'telegram' ? (await import('@/lib/telegram-bot-manager')).resolveTelegramContact : undefined;
    return NextResponse.json({ ok: true, ...(await prepareContact(platform, body.contact, resolve, accountId)) });
  } catch (error) {
    if (error instanceof ContactError) return bad(error.message);
    throw error;
  }
}
