import { NextResponse } from 'next/server';
import {
  getAllBotStatuses,
  logoutBot,
  removeWhatsAppAccount,
  setAccountantRole,
  startBot,
  stopBot,
  sendWhatsAppMessage,
} from '@/lib/bot-manager';
import { isAccountantEntitled } from '@/lib/messengers/accountant-entitlement';
import {
  LEGACY_WHATSAPP_ACCOUNT_ID,
  createWhatsAppAccount,
  getWhatsAppAccount,
  listWhatsAppAccounts,
  readWhatsAppAccountSettings,
  renameWhatsAppAccount,
  writeWhatsAppAccountSettings,
  type WhatsAppAccountSettings,
  type WhatsAppProvider,
} from '@/lib/messengers/whatsapp-accounts';
import { changeBlacklist, normalizeReplyMode } from '@/lib/messengers/contacts';
import { isValidReplyLimit } from '@/lib/messengers/reply-limit';
import { isWhatsAppAgentProvider } from '@/lib/messengers/providers';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

function response() {
  const accounts = getAllBotStatuses();
  const legacy = accounts.find((account) => account.id === LEGACY_WHATSAPP_ACCOUNT_ID)!;
  return NextResponse.json({ ...legacy, accounts });
}
export async function GET(req: Request) {
  const accountId = new URL(req.url).searchParams.get('accountId');
  if (!accountId) return response();
  try {
    const account = getAllBotStatuses().find((entry) => entry.id === accountId);
    if (!account) throw new Error('WhatsApp account was not found.');
    return NextResponse.json({ account, settings: readWhatsAppAccountSettings(accountId) });
  } catch (error) {
    return NextResponse.json({ error: error instanceof Error ? error.message : 'WhatsApp account was not found.' }, { status: 404 });
  }
}
function updateSettings(accountId: string, body: Record<string, unknown>): WhatsAppAccountSettings {
  const current = readWhatsAppAccountSettings(accountId);
  const next = { ...current };
  if ('enabled' in body) {
    if (typeof body.enabled !== 'boolean') throw new Error('enabled must be a boolean.');
    next.enabled = body.enabled;
  }
  if ('defaultProvider' in body) {
    if (!isWhatsAppAgentProvider(body.defaultProvider)) {
      throw new Error('defaultProvider must be a supported WhatsApp provider.');
    }
    next.defaultProvider = body.defaultProvider as WhatsAppProvider;
  }
  if ('systemPrompt' in body) {
    if (typeof body.systemPrompt !== 'string' || !body.systemPrompt.trim() || body.systemPrompt.length > 4000) {
      throw new Error('systemPrompt must be 1–4000 characters.');
    }
    next.systemPrompt = body.systemPrompt.trim();
  }
  if ('replyMode' in body) {
    if (body.replyMode !== 'all' && body.replyMode !== 'only') throw new Error('replyMode must be all or only.');
    next.replyMode = normalizeReplyMode(body.replyMode);
  }
  for (const field of ['allowlist', 'blacklist'] as const) {
    if (!(field in body)) continue;
    if (!Array.isArray(body[field])) throw new Error(`${field} must be a list.`);
    next[field] = changeBlacklist('whatsapp', [], { set: body[field] });
  }
  if ('maxReplies' in body) {
    if (!isValidReplyLimit('maxReplies', body.maxReplies)) throw new Error('maxReplies must be a whole number from 1 to 100.');
    next.maxReplies = body.maxReplies as number;
  }
  if ('replyWindowMinutes' in body) {
    if (!isValidReplyLimit('windowMinutes', body.replyWindowMinutes)) throw new Error('replyWindowMinutes must be a whole number from 1 to 1440.');
    next.replyWindowMinutes = body.replyWindowMinutes as number;
  }
  return writeWhatsAppAccountSettings(accountId, next);
}
export async function POST(req: Request) {
  let body: Record<string, unknown>;
  try {
    const raw = await req.json();
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new Error();
    body = raw;
  } catch {
    return NextResponse.json({ ok: false, error: 'Invalid JSON body.' }, { status: 400 });
  }
  const action = body.action;
  try {
    if (action === 'create') {
      const account = createWhatsAppAccount(body.label);
      const result = startBot({ accountId: account.id, accountantEnabled: await isAccountantEntitled() });
      return NextResponse.json({ ...result, account, accounts: getAllBotStatuses() }, { status: result.ok ? 200 : 409 });
    }
    const accountId = typeof body.accountId === 'string' ? body.accountId : LEGACY_WHATSAPP_ACCOUNT_ID;
    getWhatsAppAccount(accountId);
    if (action === 'start') {
      const result = startBot({ accountId, accountantEnabled: await isAccountantEntitled() });
      return NextResponse.json(result, { status: result.ok ? 200 : 409 });
    }
    if (action === 'e2e_send_second_to_personal') {
      if (process.env.CORTEX_WHATSAPP_LIVE_E2E !== '1'
        || req.headers.get('x-cortex-whatsapp-live-e2e') !== '1') {
        return NextResponse.json({ ok: false, error: 'Unknown action' }, { status: 404 });
      }
      if (Object.keys(body).some((key) => key !== 'action' && key !== 'text')) {
        return NextResponse.json({ ok: false, error: 'Unexpected test input.' }, { status: 400 });
      }
      if (typeof body.text !== 'string' || !/^CORTEX_E2E [A-Za-z0-9_-]{1,120}$/.test(body.text)) {
        return NextResponse.json({ ok: false, error: 'Invalid test message.' }, { status: 400 });
      }
      const accounts = listWhatsAppAccounts();
      const personal = accounts.find((account) => account.id === LEGACY_WHATSAPP_ACCOUNT_ID);
      const second = accounts.find((account) => account.id !== LEGACY_WHATSAPP_ACCOUNT_ID);
      if (!personal?.linkedNumber || !second?.linkedNumber) {
        return NextResponse.json({ ok: false, error: 'Two linked WhatsApp accounts are required.' }, { status: 409 });
      }
      const result = await sendWhatsAppMessage(personal.linkedNumber, body.text, second.id);
      return NextResponse.json(result, { status: result.ok ? 200 : 409 });
    }
    if (action === 'stop') return NextResponse.json(stopBot(accountId));
    if (action === 'rename') return NextResponse.json({ ok: true, account: renameWhatsAppAccount(accountId, body.label) });
    if (action === 'update_settings') return NextResponse.json({ ok: true, settings: updateSettings(accountId, body) });
    if (action === 'set_accountant') {
      if (typeof body.enabled !== 'boolean') {
        return NextResponse.json({ ok: false, error: 'enabled must be a boolean.' }, { status: 400 });
      }
      const result = await setAccountantRole(accountId, body.enabled, await isAccountantEntitled());
      return NextResponse.json(result, { status: result.ok ? 200 : 409 });
    }
    if (action === 'logout') {
      if (body.confirm !== true) return NextResponse.json({ ok: false, error: 'logout requires confirm=true after an explicit user request.' }, { status: 400 });
      const result = await logoutBot(accountId);
      return NextResponse.json(result, { status: result.ok ? 200 : 409 });
    }
    if (action === 'remove') {
      if (body.confirm !== true) return NextResponse.json({ ok: false, error: 'remove requires confirm=true after an explicit user request.' }, { status: 400 });
      const result = await removeWhatsAppAccount(accountId);
      return NextResponse.json(result, { status: result.ok ? 200 : 409 });
    }
    return NextResponse.json({ ok: false, error: 'Unknown action' }, { status: 400 });
  } catch (error) {
    return NextResponse.json({ ok: false, error: error instanceof Error ? error.message : 'WhatsApp account operation failed.' }, { status: 400 });
  }
}
