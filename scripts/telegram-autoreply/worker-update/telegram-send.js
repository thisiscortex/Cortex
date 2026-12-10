// Proactive sending and the owner's do-not-reply list for the Telegram worker.
// Pure with respect to the client: the worker passes its TelegramClient and the
// `Api` namespace in, so the same code runs against a fake client in tests.

const MAX_TEXT = 4000;

function fail(code, error) {
  return { ok: false, code, error };
}

// Telegram's RPC errors carry the reason in `errorMessage` (e.g. PEER_FLOOD,
// FLOOD_WAIT_30) or only in `message` for local failures.
function describeError(err) {
  const reason = String((err && (err.errorMessage || err.message)) || err || '');
  if (/PEER_FLOOD/.test(reason)) {
    return fail('peer_flood', 'Telegram limited this account from messaging people who have not written first (PEER_FLOOD). Wait before trying again.');
  }
  const wait = /FLOOD_WAIT_?(\d+)?/.exec(reason);
  if (wait) return fail('flood_wait', `Telegram asks to wait${wait[1] ? ` ${wait[1]} seconds` : ''} before sending more.`);
  if (/USER_PRIVACY_RESTRICTED|USER_IS_BLOCKED|INPUT_USER_DEACTIVATED/.test(reason)) {
    return fail('not_allowed', 'This person does not accept messages from this account.');
  }
  if (/Cannot find any entity|PEER_ID_INVALID|USERNAME_NOT_OCCUPIED|USERNAME_INVALID/.test(reason)) {
    return fail('unknown_peer', 'Telegram could not find that person. Use their @username or phone number; an id only works for someone this account already knows.');
  }
  return fail('send_failed', reason.slice(0, 200) || 'Telegram could not send the message.');
}

// Resolves who to send to. A phone that is not a contact has to be imported
// first; `imported` tells the caller to remove it again afterwards.
async function resolveTarget(client, Api, recipient) {
  if (recipient.kind === 'username') return { entity: await client.getInputEntity(recipient.value) };
  if (recipient.kind === 'id') return { entity: await client.getInputEntity(BigInt(recipient.value.replace(/^id:/, ''))) };
  try {
    return { entity: await client.getInputEntity(recipient.value) };
  } catch {
    // Not in the contacts: fall through to importing it.
  }
  const result = await client.invoke(new Api.contacts.ImportContacts({
    contacts: [new Api.InputPhoneContact({
      clientId: BigInt(Date.now()),
      phone: recipient.value,
      firstName: 'Cortex contact',
      lastName: '',
    })],
  }));
  const user = result && result.users && result.users[0];
  if (!user) return null;
  return { entity: await client.getInputEntity(user), imported: true };
}

async function sendTelegramDirect({ client, Api, recipient, text, record, log }) {
  if (!recipient || !['phone', 'username', 'id'].includes(recipient.kind) || typeof recipient.value !== 'string') {
    return fail('invalid_recipient', 'The recipient is not a phone number, @username or id.');
  }
  if (typeof text !== 'string' || !text.trim() || text.length > MAX_TEXT) {
    return fail('invalid_text', `The message must be 1-${MAX_TEXT} characters.`);
  }
  let target;
  try {
    target = await resolveTarget(client, Api, recipient);
  } catch (err) {
    return describeError(err);
  }
  if (!target) return fail('not_on_telegram', 'That phone number is not registered on Telegram.');
  let sent;
  try {
    sent = await client.sendMessage(target.entity, { message: text });
  } catch (err) {
    return describeError(err);
  } finally {
    if (target.imported) {
      try { await client.invoke(new Api.contacts.DeleteContacts({ id: [target.entity] })); } catch { /* the contact stays; harmless */ }
    }
  }
  const userId = String((target.entity && target.entity.userId) || (sent && sent.peerId && sent.peerId.userId) || '');
  const contactId = userId ? `telegram:${userId}` : undefined;
  if (contactId) {
    try { record(contactId, text); } catch { /* the reply just arrives without context */ }
    if (log) log('outbound_sent', { contactId, body: text });
  }
  return { ok: true, ...(contactId ? { contactId } : {}) };
}

// The owner's list holds "+<phone>", "@username" (lower case) and "id:<n>".
function isTelegramBlacklisted(list, senderId, sender) {
  if (!Array.isArray(list) || !list.length) return false;
  if (senderId && list.includes(`id:${senderId}`)) return true;
  const username = sender && sender.username ? `@${String(sender.username).toLowerCase()}` : '';
  if (username && list.includes(username)) return true;
  const phone = sender && sender.phone ? `+${String(sender.phone).replace(/\D/g, '')}` : '';
  return !!phone && list.includes(phone);
}

// The allowlist has the same stored form; "all" (the default) answers everyone.
function isTelegramAllowed(settings, senderId, sender) {
  if (!settings || settings.replyMode !== 'only') return true;
  return isTelegramBlacklisted(settings.allowlist, senderId, sender);
}

module.exports = { sendTelegramDirect, isTelegramBlacklisted, isTelegramAllowed, describeError };
