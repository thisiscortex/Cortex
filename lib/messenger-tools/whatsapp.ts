import { getAllBotStatuses, getBotLogs, getBotStatus, isWhatsAppLinked } from '@/lib/bot-manager';
import { getWhatsAppAccount, LEGACY_WHATSAPP_ACCOUNT_ID, readWhatsAppAccountSettings } from '@/lib/messengers/whatsapp-accounts';
import { MessengerToolError, type MessengerToolArguments } from './contract';
import { approve, internal, type MessengerAuthority } from './host';
import { accountIdOf, readBlacklist, readReplyLimit, readReplyScope } from './messaging';
import { redactLoginSecrets } from './redact';

/**
 * WhatsApp auto-reply tools. Every tool takes an optional `accountId` (omitted
 * means Personal); settings are per account and written through `/api/bot`,
 * the route the account panel uses.
 */
const LOG_BYTES = 16 * 1024;
const SECRET_FREE = 'Credentials and QR codes are never returned to the agent; the user completes sign-in in the Cortex panel.';

const tail = (text: string, lines: number) => redactLoginSecrets(text).split('\n').slice(-lines).join('\n').slice(-LOG_BYTES);
const accountSummary = () => getAllBotStatuses().map((account) => ({
  id: account.id, label: account.label, linkedNumber: account.linkedNumber,
  linked: account.linked, running: account.running, state: account.state,
  autoReply: account.autoReply, usedForAccountant: account.accountant,
}));
const cardLine = (accountId: string) => `WhatsApp account: ${getWhatsAppAccount(accountId).label}`;

export async function whatsappStatus(authority: MessengerAuthority, args: MessengerToolArguments) {
  const accountId = accountIdOf(args);
  const account = getWhatsAppAccount(accountId);
  const settings = readWhatsAppAccountSettings(accountId);
  const status = getBotStatus(accountId);
  const linked = isWhatsAppLinked(accountId);
  const [active, qr] = await Promise.all([
    internal(authority, '/api/bot/auto-reply-default').catch(() => ({ active: [] as string[] })),
    status.state === 'qr'
      ? internal(authority, `/api/bot/qr?accountId=${encodeURIComponent(accountId)}`).catch(() => ({ dataUrl: null }))
      : Promise.resolve({ dataUrl: null }),
  ]);
  const activeProviders = (active.active ?? []) as string[];
  const enabled = settings.enabled ? [settings.defaultProvider] : [];
  const who = accountId === LEGACY_WHATSAPP_ACCOUNT_ID ? '' : ` (account ${account.label})`;
  const idArg = accountId === LEGACY_WHATSAPP_ACCOUNT_ID ? '' : `, accountId:"${accountId}"`;
  let nextStep = `WhatsApp is connected${who}.`;
  if (!status.running) nextStep = linked
    ? `Stopped${who}. Start it with whatsapp_set_running {running:true${idArg}}. To link a different number, log out first with whatsapp_logout, or add another account with whatsapp_account_add.`
    : `Stopped and no number is linked${who}. Start it with whatsapp_set_running {running:true${idArg}}; the user scans the QR pop-up in the Cortex window.`;
  else if (status.state === 'qr') nextStep = `Waiting for a scan${who}. The QR code is already showing as a pop-up in the Cortex window (or under Auto-reply → WhatsApp → Show QR): tell the user to look there and scan it with WhatsApp → Linked devices → Link a device. ${SECRET_FREE}`;
  else if (status.state !== 'ready') nextStep = `State is ${status.state}${status.notice ? ` (${status.notice})` : ''}. Check again in a few seconds.`;
  if (!activeProviders.length) nextStep += ' No provider is signed in, so auto-reply cannot answer: ask the user to sign in to Claude, Codex, Grok, Antigravity, or Muse.';
  else if (!enabled.length) nextStep += ' No auto-reply provider is on: use whatsapp_auto_reply_set.';
  return {
    account: { id: account.id, label: account.label, linkedNumber: account.linkedNumber },
    accounts: accountSummary(),
    bot: status, linked, qrReady: !!qr.dataUrl,
    autoReply: { providers: enabled, signedInProviders: activeProviders, systemPrompt: settings.systemPrompt },
    blacklist: readBlacklist('whatsapp', accountId),
    replyScope: readReplyScope('whatsapp', accountId),
    replyLimit: readReplyLimit('whatsapp', accountId),
    nextStep,
  };
}

export function whatsappLogs(args: MessengerToolArguments) {
  const accountId = accountIdOf(args);
  return { accountId, running: getBotStatus(accountId).running, logs: tail(getBotLogs(undefined, accountId), Number(args.lines ?? 80)) };
}

export function whatsappAccountsList() {
  return {
    accounts: accountSummary(),
    nextStep: 'Pass an account id as accountId to any whatsapp_* or accountant_* tool; omit it for Personal (accountant_* tools then use the account used for Accountant). whatsapp_account_add links another number.',
  };
}

export async function whatsappSetRunning(authority: MessengerAuthority, args: MessengerToolArguments) {
  const accountId = accountIdOf(args);
  const running = args.running === true;
  if (running === getBotStatus(accountId).running) return { changed: false, ...(await whatsappStatus(authority, args)) };
  if (running) {
    await approve(authority, 'Start WhatsApp auto-reply?', 'cortex.whatsapp_set_running start',
      'WhatsApp will connect to the linked account and may answer incoming messages with the enabled AI providers.',
      `${cardLine(accountId)}\nAction: start`);
  }
  const result = await internal(authority, '/api/bot', { method: 'POST', body: { action: running ? 'start' : 'stop', accountId } });
  if (running) {
    // The panel shows QR/ready within seconds; report the state it reaches.
    const deadline = Date.now() + 15_000;
    while (Date.now() < deadline && ['loading', 'stopped'].includes(getBotStatus(accountId).state)) {
      await new Promise((resolve) => setTimeout(resolve, 1000));
    }
  }
  return { changed: result.ok !== false, ...(await whatsappStatus(authority, args)) };
}

/** One default provider per account: the flags pick it (true) or switch auto-reply off (all false). */
export async function whatsappAutoReplySet(authority: MessengerAuthority, args: MessengerToolArguments) {
  const accountId = accountIdOf(args);
  const current = readWhatsAppAccountSettings(accountId);
  const flags = args.providers as Record<string, boolean> | undefined;
  const body: Record<string, unknown> = {};
  if (flags) {
    const on = Object.keys(flags).filter((name) => flags[name]);
    if (on.length > 1) throw new MessengerToolError('one_default_provider', `A WhatsApp account has one default provider; got ${on.join(', ')}. Pick one. Nothing changed.`, 400);
    if (on.length === 1) { body.enabled = true; body.defaultProvider = on[0]; }
    else if (current.enabled && flags[current.defaultProvider] === false) body.enabled = false;
  }
  if (args.systemPrompt !== undefined) body.systemPrompt = String(args.systemPrompt).trim();
  if (body.enabled === true || body.systemPrompt !== undefined) {
    await approve(authority, 'Change WhatsApp auto-reply?', 'cortex.whatsapp_auto_reply_set',
      'This controls which AI answers WhatsApp messages and what it is told to say.',
      [cardLine(accountId),
        body.enabled === true ? `Default provider: ${String(body.defaultProvider)}` : body.enabled === false ? 'Auto-reply: off' : '',
        body.systemPrompt !== undefined ? `New system prompt:\n${String(body.systemPrompt).slice(0, 1500)}` : ''].filter(Boolean).join('\n'));
  }
  if (body.enabled === true) {
    // Only a provider that can answer may be switched on; the panel enforces the same rule.
    const active = ((await internal(authority, '/api/bot/auto-reply-default')).active ?? []) as string[];
    if (!active.includes(String(body.defaultProvider))) {
      throw new MessengerToolError('provider_not_signed_in', `${String(body.defaultProvider)} is not signed in. Ask the user to sign in first; nothing changed.`, 409);
    }
  }
  if (!Object.keys(body).length) return { accountId, changed: false, providers: current.enabled ? current.defaultProvider : 'none', systemPromptChanged: false };
  await internal(authority, '/api/bot', { method: 'POST', body: { action: 'update_settings', accountId, ...body } });
  const next = readWhatsAppAccountSettings(accountId);
  return { accountId, changed: true, providers: next.enabled ? next.defaultProvider : 'none', systemPromptChanged: args.systemPrompt !== undefined };
}

export async function whatsappLogout(authority: MessengerAuthority, args: MessengerToolArguments) {
  const accountId = accountIdOf(args);
  await approve(authority, 'Log out of WhatsApp?', 'cortex.whatsapp_logout',
    'WhatsApp auto-reply stops, this computer is removed from the phone\'s Linked devices (when connected) and the saved session is deleted, so another number can be linked with a new QR. Accountant company settings stay.',
    `${cardLine(accountId)}\nAccount linked now: ${isWhatsAppLinked(accountId) ? 'yes' : 'no'}\nWhatsApp running now: ${getBotStatus(accountId).running ? 'yes' : 'no'}`);
  const result = await internal(authority, '/api/bot', { method: 'POST', body: { action: 'logout', confirm: true, accountId } }, 45_000);
  return {
    accountId, loggedOut: true, unlinkedFromPhone: result.unlinkedFromPhone === true, ...(result.note ? { note: result.note } : {}),
    linked: isWhatsAppLinked(accountId),
    nextStep: 'To connect another number, ask the user, then start WhatsApp with whatsapp_set_running {running:true}: the QR code appears as a pop-up in the Cortex window for them to scan with the other phone.',
  };
}

export async function whatsappAccountAdd(authority: MessengerAuthority, args: MessengerToolArguments) {
  await approve(authority, 'Add a WhatsApp account?', 'cortex.whatsapp_account_add',
    'Cortex creates a separate WhatsApp account and starts linking it: a QR code appears in the Cortex window for the user to scan with that phone. Nothing is sent to anyone.',
    `Label: ${typeof args.label === 'string' && args.label.trim() ? args.label.trim() : '(default)'}`);
  const result = await internal(authority, '/api/bot', { method: 'POST', body: { action: 'create', ...(args.label === undefined ? {} : { label: args.label }) } }, 30_000);
  const id = result.account?.id as string;
  return {
    account: { id, label: result.account?.label }, accounts: accountSummary(),
    nextStep: `The QR code is showing as a pop-up in the Cortex window: ask the user to scan it with the phone to link. ${SECRET_FREE} Then pass accountId "${id}" to the other tools. The new account starts with auto-reply off and is not used for Accountant: ask the user which job it should do.`,
  };
}

export async function whatsappAccountRename(args: MessengerToolArguments, authority: MessengerAuthority) {
  const accountId = accountIdOf(args);
  const result = await internal(authority, '/api/bot', { method: 'POST', body: { action: 'rename', accountId, label: args.label } });
  return { account: result.account, accounts: accountSummary() };
}

export async function whatsappAccountRemove(authority: MessengerAuthority, args: MessengerToolArguments) {
  const accountId = accountIdOf(args);
  if (accountId === LEGACY_WHATSAPP_ACCOUNT_ID) throw new MessengerToolError('personal_account', 'The Personal account cannot be removed. Use whatsapp_logout to unlink its number. Nothing changed.', 409);
  await approve(authority, 'Remove this WhatsApp account?', 'cortex.whatsapp_account_remove',
    'The account is logged out (removed from the phone\'s Linked devices when connected) and deleted from Cortex with its saved session. This cannot be undone.',
    cardLine(accountId));
  const result = await internal(authority, '/api/bot', { method: 'POST', body: { action: 'remove', confirm: true, accountId } }, 45_000);
  return { removed: true, unlinkedFromPhone: result.unlinkedFromPhone === true, ...(result.note ? { note: result.note } : {}), accounts: accountSummary() };
}
