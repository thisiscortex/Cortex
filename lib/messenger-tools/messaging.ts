import {
  ContactError,
  changeBlacklist,
  defaultCountryCode,
  normalizeCountryCode,
  normalizeReplyMode,
  type ReplyMode,
  normalizePhone,
  parseTelegramRef,
  type TelegramRef,
} from '@/lib/messengers/contacts';
import type { MessengerSendResult, SendRecipient } from '@/lib/messengers/send-rpc';
import { sendWhatsAppMessage } from '@/lib/bot-manager';
import { sendTelegramMessage } from '@/lib/telegram-bot-manager';
import { loadSettings } from '@/lib/settings';
import { defaultAccountantAccountId, getWhatsAppAccount, LEGACY_WHATSAPP_ACCOUNT_ID, readWhatsAppAccountSettings } from '@/lib/messengers/whatsapp-accounts';
import { MessengerToolError, type MessengerToolArguments } from './contract';
import { approve, internal, type MessengerAuthority } from './host';

/**
 * Agent-initiated messages and the "do not auto-reply" lists for WhatsApp and
 * Telegram. Everything that reaches a person goes through one approval card
 * that shows the exact numbers and text, so a model cannot message anyone the
 * owner did not see. The workers do the sending; this only validates, asks and
 * reports what really happened per recipient.
 */

type Platform = 'whatsapp' | 'telegram';

const MAX_RECIPIENTS = 5;
/** Pause between recipients: a burst of first messages is what gets an account limited. */
const SPACING_MS = [1500, 3000] as const;
/** The MCP call is cut off at 55 s and the approval can use most of the wait. */
const SEND_BUDGET_MS = 40_000;
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

const label = (platform: Platform) => (platform === 'whatsapp' ? 'WhatsApp' : 'Telegram');

function asToolError(error: unknown): never {
  if (error instanceof ContactError) throw new MessengerToolError(error.code, error.message, 400);
  throw error;
}

function countryCodeOf(args: MessengerToolArguments): string | null {
  try { return normalizeCountryCode(args.countryCode) ?? defaultCountryCode(); } catch (error) { return asToolError(error); }
}

function parseRecipients(platform: Platform, values: unknown, countryCode: string | null): SendRecipient[] {
  if (!Array.isArray(values) || !values.length) throw new MessengerToolError('invalid_arguments', 'Give at least one recipient.');
  const seen = new Set<string>();
  const recipients: SendRecipient[] = [];
  try {
    for (const value of values) {
      const recipient: SendRecipient = platform === 'whatsapp'
        ? { kind: 'phone', value: normalizePhone(value, countryCode) }
        : parseTelegramRef(value, countryCode);
      const key = `${recipient.kind}:${recipient.value}`;
      if (!seen.has(key)) { seen.add(key); recipients.push(recipient); }
    }
  } catch (error) { return asToolError(error); }
  if (recipients.length > MAX_RECIPIENTS) {
    throw new MessengerToolError('too_many_recipients', `At most ${MAX_RECIPIENTS} recipients per message. Split the request; nothing was sent.`);
  }
  return recipients;
}

const show = (recipient: SendRecipient) => (recipient.kind === 'phone' ? `+${recipient.value.replace(/^\+/, '')}` : recipient.value);

/** Which WhatsApp account a tool acts on; Telegram has one account. Omitted means Personal. */
export const accountIdOf = (args: MessengerToolArguments): string =>
  typeof args.accountId === 'string' ? getWhatsAppAccount(args.accountId).id : LEGACY_WHATSAPP_ACCOUNT_ID;

export const accountantAccountIdOf = (args: MessengerToolArguments): string =>
  typeof args.accountId === 'string' ? getWhatsAppAccount(args.accountId).id : defaultAccountantAccountId();

/** Card line naming the account, so an owner with several numbers sees which one changes. */
const accountLine = (platform: Platform, accountId: string): string =>
  platform === 'whatsapp' ? `WhatsApp account: ${getWhatsAppAccount(accountId).label}\n` : '';

/**
 * WhatsApp settings are per account (Personal maps onto the global settings),
 * written through the route the panel uses; Telegram stays on /api/settings.
 */
async function saveSettings(authority: MessengerAuthority, platform: Platform, accountId: string,
  whatsapp: Record<string, unknown>, telegram: Record<string, unknown>) {
  if (platform === 'whatsapp') await internal(authority, '/api/bot', { method: 'POST', body: { action: 'update_settings', accountId, ...whatsapp } });
  else await internal(authority, '/api/settings', { method: 'PATCH', body: telegram });
}

function dispatch(platform: Platform, recipient: SendRecipient, text: string, accountId: string): Promise<MessengerSendResult> {
  return platform === 'whatsapp'
    ? sendWhatsAppMessage((recipient as { value: string }).value, text, accountId)
    : sendTelegramMessage(recipient, text);
}

export async function sendMessages(authority: MessengerAuthority, platform: Platform, args: MessengerToolArguments, ready: () => string | null): Promise<Record<string, unknown>> {
  const text = String(args.text ?? '');
  const accountId = accountIdOf(args);
  const recipients = parseRecipients(platform, args.recipients, countryCodeOf(args));
  const notReady = ready();
  if (notReady) throw new MessengerToolError('not_connected', `${notReady} Nothing was sent.`, 409);

  const note = platform === 'telegram'
    ? '\nA phone number that is not one of your Telegram contacts is added to your contacts for the send and removed again afterwards.'
    : '';
  await approve(authority, `Send a ${label(platform)} message?`, `cortex.${platform}_send_message`,
    `Cortex sends this exact message from your ${label(platform)} account. Sending to people who have not written to you first can get an account limited, so keep it to people who expect it.${note}`,
    `${accountLine(platform, accountId)}To: ${recipients.map(show).join(', ')}\nMessage (${text.length} characters):\n${text.slice(0, 600)}${text.length > 600 ? '…' : ''}`);

  const startedAt = Date.now();
  const results: Array<Record<string, unknown>> = [];
  for (const [index, recipient] of recipients.entries()) {
    if (!authority.isActive()) {
      results.push({ to: show(recipient), status: 'skipped', error: 'The turn ended before this was sent.' });
      continue;
    }
    if (index > 0) await sleep(SPACING_MS[0] + Math.random() * (SPACING_MS[1] - SPACING_MS[0]));
    if (Date.now() - startedAt > SEND_BUDGET_MS) {
      results.push({ to: show(recipient), status: 'skipped', error: 'Out of time for this call. Send this one in a new request.' });
      continue;
    }
    const outcome = await dispatch(platform, recipient, text, accountId);
    results.push(outcome.ok
      ? { to: show(recipient), status: 'sent' }
      : { to: show(recipient), status: 'failed', code: outcome.code, error: outcome.error });
  }
  const sent = results.filter((result) => result.status === 'sent').length;
  return {
    sent, total: recipients.length, results,
    nextStep: sent === recipients.length
      ? `Delivered to ${sent}. Replies are answered by auto-reply (which is told what was sent first) unless the person is on the blacklist.`
      : 'Report exactly which recipients got it and which did not, with the reason. Do not retry a failed one without asking the user.',
  };
}

export function readBlacklist(platform: Platform, accountId = LEGACY_WHATSAPP_ACCOUNT_ID): string[] {
  if (platform === 'whatsapp') return readWhatsAppAccountSettings(accountId).blacklist;
  return loadSettings().telegramBlacklist;
}

export async function setBlacklist(authority: MessengerAuthority, platform: Platform, args: MessengerToolArguments): Promise<Record<string, unknown>> {
  if (args.add === undefined && args.remove === undefined && args.set === undefined) {
    throw new MessengerToolError('invalid_arguments', 'Give add, remove and/or set.');
  }
  const accountId = accountIdOf(args);
  const current = readBlacklist(platform, accountId);
  let next: string[];
  try {
    next = changeBlacklist(platform, current, { add: args.add, remove: args.remove, set: args.set, countryCode: countryCodeOf(args) });
  } catch (error) { return asToolError(error); }
  const added = next.filter((entry) => !current.includes(entry));
  const removed = current.filter((entry) => !next.includes(entry));
  if (!added.length && !removed.length) {
    return { accountId, blacklist: next, changed: false, nextStep: 'Already the way you asked: nothing changed.' };
  }
  await approve(authority, `Change the ${label(platform)} do-not-reply list?`, `cortex.${platform}_blacklist_set`,
    `${label(platform)} auto-reply never answers anyone on this list. Takes effect on the next incoming message.`,
    `${accountLine(platform, accountId)}${added.length ? `Add: ${added.join(', ')}\n` : ''}${removed.length ? `Remove: ${removed.join(', ')}\n` : ''}List after: ${next.length ? next.join(', ') : '(empty)'}`);
  await saveSettings(authority, platform, accountId, { blacklist: next }, { telegramBlacklist: next });
  return {
    accountId, blacklist: readBlacklist(platform, accountId), changed: true, added, removed,
    nextStep: 'Saved. The worker reads the list on every incoming message, so no restart is needed. A running Telegram add-on from before this feature may ignore the list until it is updated.',
  };
}

const REPLY_LIMIT_KEYS = {
  whatsapp: { maxReplies: 'whatsappMaxReplies', windowMinutes: 'whatsappReplyWindowMinutes' },
  telegram: { maxReplies: 'telegramMaxReplies', windowMinutes: 'telegramReplyWindowMinutes' },
} as const;

export function readReplyLimit(platform: Platform, accountId = LEGACY_WHATSAPP_ACCOUNT_ID): { maxReplies: number; windowMinutes: number } {
  if (platform === 'whatsapp') {
    const account = readWhatsAppAccountSettings(accountId);
    return { maxReplies: account.maxReplies, windowMinutes: account.replyWindowMinutes };
  }
  const settings = loadSettings();
  const keys = REPLY_LIMIT_KEYS.telegram;
  return { maxReplies: settings[keys.maxReplies], windowMinutes: settings[keys.windowMinutes] };
}

/**
 * The per-contact reply cap: at most `maxReplies` auto-replies to one person in
 * `windowMinutes`. Either or both may be given; the owner approves the end state.
 */
export async function setReplyLimit(authority: MessengerAuthority, platform: Platform, args: MessengerToolArguments): Promise<Record<string, unknown>> {
  if (args.maxReplies === undefined && args.windowMinutes === undefined) {
    throw new MessengerToolError('invalid_arguments', 'Give maxReplies and/or windowMinutes.');
  }
  const accountId = accountIdOf(args);
  const current = readReplyLimit(platform, accountId);
  const next = {
    maxReplies: args.maxReplies === undefined ? current.maxReplies : Number(args.maxReplies),
    windowMinutes: args.windowMinutes === undefined ? current.windowMinutes : Number(args.windowMinutes),
  };
  if (next.maxReplies === current.maxReplies && next.windowMinutes === current.windowMinutes) {
    return { accountId, replyLimit: current, changed: false, nextStep: 'Already the way you asked: nothing changed.' };
  }
  const describe = (limit: typeof current) => `${limit.maxReplies} replies per person every ${limit.windowMinutes} min`;
  await approve(authority, `Change the ${label(platform)} reply limit?`, `cortex.${platform}_reply_limit_set`,
    `${label(platform)} auto-reply answers one person at most this often; further messages in the window get no reply. This is what stops two auto-replies answering each other forever. Takes effect on the next incoming message.`,
    `${accountLine(platform, accountId)}Now: ${describe(current)}\nAfter: ${describe(next)}`);
  const keys = REPLY_LIMIT_KEYS[platform];
  await saveSettings(authority, platform, accountId,
    { maxReplies: next.maxReplies, replyWindowMinutes: next.windowMinutes },
    { [keys.maxReplies]: next.maxReplies, [keys.windowMinutes]: next.windowMinutes });
  return {
    accountId, replyLimit: readReplyLimit(platform, accountId), changed: true,
    nextStep: platform === 'telegram'
      ? 'Saved. The worker reads it on every incoming message, so no restart is needed. A Telegram add-on from before this feature ignores it until it is updated.'
      : 'Saved. The worker reads it on every incoming message, so no restart is needed.',
  };
}

export function readReplyScope(platform: Platform, accountId = LEGACY_WHATSAPP_ACCOUNT_ID): { mode: ReplyMode; allowlist: string[] } {
  const settings = loadSettings();
  if (platform === 'whatsapp') {
    const account = readWhatsAppAccountSettings(accountId);
    return { mode: account.replyMode, allowlist: account.allowlist };
  }
  return { mode: settings.telegramReplyMode, allowlist: settings.telegramAllowlist };
}

/**
 * Who the bot answers: everyone (default) or only the allowlist. Changing the
 * mode and editing the list are one approval, so the owner sees the end state.
 */
export async function setReplyScope(authority: MessengerAuthority, platform: Platform, args: MessengerToolArguments): Promise<Record<string, unknown>> {
  if (args.mode === undefined && args.add === undefined && args.remove === undefined && args.set === undefined) {
    throw new MessengerToolError('invalid_arguments', 'Give mode and/or add, remove, set.');
  }
  const accountId = accountIdOf(args);
  const current = readReplyScope(platform, accountId);
  const mode = args.mode === undefined ? current.mode : normalizeReplyMode(args.mode);
  let allowlist: string[];
  try {
    allowlist = changeBlacklist(platform, current.allowlist, { add: args.add, remove: args.remove, set: args.set, countryCode: countryCodeOf(args) });
  } catch (error) { return asToolError(error); }
  const added = allowlist.filter((entry) => !current.allowlist.includes(entry));
  const removed = current.allowlist.filter((entry) => !allowlist.includes(entry));
  if (mode === current.mode && !added.length && !removed.length) {
    return { accountId, replyScope: current, changed: false, nextStep: 'Already the way you asked: nothing changed.' };
  }
  await approve(authority, `Change who ${label(platform)} auto-reply answers?`, `cortex.${platform}_reply_scope_set`,
    mode === 'only'
      ? `${label(platform)} auto-reply will answer only the people on this list. Takes effect on the next incoming message.`
      : `${label(platform)} auto-reply will answer everyone (except the do-not-reply list). Takes effect on the next incoming message.`,
    `${accountLine(platform, accountId)}Mode: ${current.mode === mode ? mode : `${current.mode} → ${mode}`}\n${added.length ? `Add: ${added.join(', ')}\n` : ''}${removed.length ? `Remove: ${removed.join(', ')}\n` : ''}List after: ${allowlist.length ? allowlist.join(', ') : '(empty)'}`);
  await saveSettings(authority, platform, accountId, { replyMode: mode, allowlist }, { telegramReplyMode: mode, telegramAllowlist: allowlist });
  return {
    accountId, replyScope: readReplyScope(platform, accountId), changed: true, added, removed,
    nextStep: mode === 'only' && !allowlist.length
      ? 'Saved, but the list is empty, so nobody gets an auto-reply until numbers are added.'
      : 'Saved. The worker reads this on every incoming message, so no restart is needed. A running Telegram add-on from before this feature may ignore it until it is updated.',
  };
}
