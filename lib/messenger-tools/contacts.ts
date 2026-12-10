import { isContactKey, listContacts, PERSONA_MAX_CHARS } from '@/lib/messengers/contact-space';
import { defaultCountryCode, normalizeCountryCode, normalizePhone, ContactError } from '@/lib/messengers/contacts';
import { listWhatsAppConversationCandidates } from '@/lib/messengers/whatsapp-conversations';
import { getWhatsAppAccount } from '@/lib/messengers/whatsapp-accounts';
import { MessengerToolError, type MessengerToolArguments } from './contract';
import { approve, internal, type MessengerAuthority } from './host';
import { accountIdOf } from './messaging';

/**
 * WhatsApp contacts and their conversations. Reads use the same library the
 * panel's routes use; writes go through `/api/messengers/contact-space`, which
 * re-validates the contact, the signed-in provider and a stale selection.
 * Anything that changes what the bot says to a person needs the owner's card.
 */
const MAX_LISTED = 100;
const PREVIEW = 120;
const ROUTE = '/api/messengers/contact-space';

function contactKey(accountId: string, args: MessengerToolArguments): string {
  if (!isContactKey('whatsapp', args.key, accountId)) {
    throw new MessengerToolError('unknown_contact', 'key must be a contact from whatsapp_contacts_list for this account. Nothing changed.', 404);
  }
  return args.key as string;
}

const nameOf = (accountId: string, key: string) => listContacts('whatsapp', accountId).find((contact) => contact.key === key)?.name ?? key;
const accountLine = (accountId: string) => `WhatsApp account: ${getWhatsAppAccount(accountId).label}`;

export function whatsappContactsList(args: MessengerToolArguments) {
  const accountId = accountIdOf(args);
  const all = listContacts('whatsapp', accountId);
  return {
    accountId, total: all.length, truncated: all.length > MAX_LISTED,
    contacts: all.slice(0, MAX_LISTED).map((contact) => ({
      key: contact.key, name: contact.name, provider: contact.provider || null,
      activeSessionId: contact.activeSessionId ?? null, waiting: contact.waiting,
      hasPersona: contact.persona.length > 0, personaPreview: contact.persona.slice(0, PREVIEW),
    })),
    nextStep: 'Use a contact key with whatsapp_contact_persona_get/set and whatsapp_conversation_*. A contact marked waiting has not written yet. whatsapp_contact_add prepares a new one.',
  };
}

export function whatsappContactPersonaGet(args: MessengerToolArguments) {
  const accountId = accountIdOf(args);
  const key = contactKey(accountId, args);
  const contact = listContacts('whatsapp', accountId).find((entry) => entry.key === key);
  return { accountId, key, name: contact?.name ?? key, persona: contact?.persona ?? '', usesSharedPersona: !contact?.persona, maxChars: PERSONA_MAX_CHARS };
}

export async function whatsappContactAdd(authority: MessengerAuthority, args: MessengerToolArguments) {
  const accountId = accountIdOf(args);
  let phone: string;
  try { phone = normalizePhone(args.phone, normalizeCountryCode(args.countryCode) ?? defaultCountryCode()); }
  catch (error) {
    if (error instanceof ContactError) throw new MessengerToolError(error.code, error.message, 400);
    throw error;
  }
  const result = await internal(authority, ROUTE, { method: 'PUT', body: { platform: 'whatsapp', accountId, contact: `+${phone}` } });
  return {
    accountId, key: result.key, phone: `+${phone}`,
    nextStep: 'The contact folder is ready; no message was sent. Set a persona with whatsapp_contact_persona_set, or message them with whatsapp_send_message (needs the user\'s approval).',
  };
}

export async function whatsappContactPersonaSet(authority: MessengerAuthority, args: MessengerToolArguments) {
  const accountId = accountIdOf(args);
  const key = contactKey(accountId, args);
  const persona = String(args.persona);
  if (persona.length > PERSONA_MAX_CHARS) throw new MessengerToolError('invalid_arguments', `persona is at most ${PERSONA_MAX_CHARS} characters.`);
  await approve(authority, persona.trim() ? 'Set this contact\'s persona?' : 'Clear this contact\'s persona?', 'cortex.whatsapp_contact_persona_set',
    persona.trim()
      ? 'Replaces the shared persona for this one person: it is how auto-reply talks to them from the next message on.'
      : 'This person goes back to the shared persona from the next message on.',
    `${accountLine(accountId)}\nContact: ${nameOf(accountId, key)}\n${persona.trim() ? `Persona:\n${persona.trim().slice(0, 1500)}` : '(cleared)'}`);
  await internal(authority, ROUTE, { method: 'PATCH', body: { platform: 'whatsapp', accountId, key, persona } });
  return { accountId, key, changed: true, usesSharedPersona: !persona.trim() };
}

export function whatsappConversationList(args: MessengerToolArguments) {
  const accountId = accountIdOf(args);
  const key = contactKey(accountId, args);
  const contact = listContacts('whatsapp', accountId).find((entry) => entry.key === key);
  const conversations = listWhatsAppConversationCandidates({ accountId, key, ...(args.provider ? { provider: args.provider as never } : {}) });
  return {
    accountId, key, name: contact?.name ?? key, provider: contact?.provider || null, activeSessionId: contact?.activeSessionId ?? null,
    conversations,
    nextStep: conversations.length
      ? 'Pick one with whatsapp_conversation_select, passing activeSessionId as expectedSessionId so a change made meanwhile is caught. Only conversations of the contact\'s current provider are listed; whatsapp_conversation_new can start fresh with another provider.'
      : 'No conversation of this provider is stored for the contact yet. whatsapp_conversation_new queues a fresh one for the next message.',
  };
}

export async function whatsappConversationChange(authority: MessengerAuthority, args: MessengerToolArguments, fresh: boolean) {
  const accountId = accountIdOf(args);
  const key = contactKey(accountId, args);
  if (!fresh && typeof args.sessionId !== 'string') throw new MessengerToolError('invalid_arguments', 'sessionId is required.');
  await approve(authority, fresh ? 'Start a new conversation for this contact?' : 'Switch this contact\'s conversation?', `cortex.whatsapp_conversation_${fresh ? 'new' : 'select'}`,
    fresh
      ? 'The next message from this person opens a fresh conversation with the provider below; the current one stays available as the previous conversation.'
      : 'The next message from this person continues the chosen conversation, and its history becomes what the bot remembers about them.',
    `${accountLine(accountId)}\nContact: ${nameOf(accountId, key)}\nProvider: ${String(args.provider)}${fresh ? '' : `\nSession: ${String(args.sessionId)}`}`);
  const result = await internal(authority, ROUTE, {
    method: 'PATCH',
    body: {
      platform: 'whatsapp', accountId, key, action: fresh ? 'new_conversation' : 'select_conversation', provider: args.provider,
      ...(fresh ? {} : { sessionId: args.sessionId, ...(args.expectedSessionId === undefined ? {} : { expectedSessionId: args.expectedSessionId }) }),
    },
  });
  return { accountId, changed: true, mapping: result.mapping };
}
