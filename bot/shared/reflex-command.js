'use strict';

// "/reflex" in a direct message. The command is read and run in code, so the AI
// never decides who may trigger what: Cortex's gate does, from the sender's
// number as WhatsApp reports it.

const fs = require('node:fs');

const TOKEN_HEADER = 'x-cortex-reflex-token';
const COMMAND = /^\/reflex(?:\s+(\d{1,2}))?(?:\s+([\s\S]+))?\s*$/i;

// Plain words also work for the owner. Asking which Reflexes there are gets the
// list; "run/chạy ... reflex ..." is read back and runs only after a yes. Every
// other sentence that mentions Reflex is ordinary chat.
const WORD = /(?<![\p{L}\p{N}])(?:reflex(?:es)?|rèlex)(?![\p{L}\p{N}])(?:\s*(?:số|number|#)?\s*(\d{1,2})(?!\d))?/iu;
// The verb has to lead to the word: "chạy reflex", not "reflex chạy thế nào".
const RUN = /(?<!\p{L})(?:run|start|trigger|chạy|kích hoạt|kích|thực hiện|bật)(?!\p{L})[^.?!\n]{0,30}?(?<!\p{L})(?:reflex|rèlex)/iu;
const ABOUT = /(?<!\p{L})(?:thế nào|như nào|ra sao|là gì|hoạt động|how(?!\s+many)|why|explain)(?!\p{L})/iu;
const LIST = new RegExp([
  '(?:bao nhiêu|những|các|danh sách|liệt kê)[^.?!]{0,20}?(?:reflex|rèlex)',
  '(?:reflex|rèlex)\\s+(?:nào|gì)(?!\\p{L})[^.?!]{0,10}[?!.]?$',
  '(?:how many|what|which|list|show)[^.?!]{0,20}?reflex',
  '^(?:reflex(?:es)?|rèlex)(?:\\s+(?:á|đi|em|nhé))*[\\s?!.]*$',
].join('|'), 'iu');
// "đừng chạy reflex" and "hôm qua anh chạy reflex" are not requests.
const NOT_NOW = /(?<!\p{L})(?:đừng|không|chưa|khỏi|đã|hôm qua|hôm nọ|lúc nãy|don't|do not|never|not|yesterday|already)(?!\p{L})[^,.;?!\n]{0,15}?(?<!\p{L})(?:run|start|trigger|chạy|kích hoạt|kích|thực hiện|bật)(?!\p{L})/iu;
const LEAD = /^(?:[\s,.:;-]|(?:để|và|to|and|giúp anh|giùm anh|dùm anh|nhé|đi)(?!\p{L}))+/iu;
const YES = /^(?:ok(?:ay|ie)?|yes|yep|ừ+m?|uh|có|đúng rồi|đúng|được|đồng ý|chạy|làm|go ahead|go)(?:\s+(?:đi|em|nhé|luôn))*[\s.!]*$/iu;

function parseReflexCommand(body, waiting = false) {
  const text = String(body || '').trim().normalize('NFC');
  const match = COMMAND.exec(text);
  if (match) return { index: match[1] ? Number(match[1]) - 1 : null, rest: (match[2] || '').trim() };
  if (waiting && YES.test(text)) return { confirm: true };
  const word = WORD.exec(text);
  if (!word || text.length > 400) return null;
  const run = RUN.test(text) && !NOT_NOW.test(text) && !ABOUT.test(text) && !/(?:reflex|rèlex)\s+(?:nào|gì)/iu.test(text);
  if (!run && (text.length > 120 || !LIST.test(text) || ABOUT.test(text))) return null;
  return {
    mention: true,
    run,
    index: word[1] ? Number(word[1]) - 1 : null,
    rest: run ? text.slice(word.index + word[0].length).replace(LEAD, '').trim() : '',
  };
}

// A batch is several messages sent in a row. Any of them may be the command;
// what follows it is part of the request. A yes counts only on its own.
function parseReflexBatch(bodies, waiting = false) {
  if (bodies.length === 1) return parseReflexCommand(bodies[0], waiting);
  for (let at = 0; at < bodies.length; at += 1) {
    const command = parseReflexCommand(bodies[at]);
    if (!command) continue;
    const rest = [command.rest, ...bodies.slice(at + 1)].map((line) => String(line).trim()).filter(Boolean).join('\n');
    return { ...command, rest };
  }
  return null;
}

// "chạy reflex check btc ..." names the Reflex instead of numbering it. The
// longest name that starts the text wins.
function namedIn(rest, workspaces) {
  const text = rest.normalize('NFC').toLowerCase();
  let best = null;
  workspaces.forEach((item, index) => {
    const name = String(item.name).normalize('NFC').toLowerCase();
    if (!text.startsWith(name) || /[\p{L}\p{N}]/u.test(text.charAt(name.length))) return;
    if (!best || name.length > best.length) best = { index, length: name.length };
  });
  return best && { index: best.index, rest: rest.slice(best.length).replace(LEAD, '').trim() };
}

// Tells Cortex that something happened; it decides whether any Reflex cares.
async function reportReflexEvent(request, { event, phone, name, text }) {
  try {
    await request({ body: { event, from: phone ? `+${phone}` : '', name, text } });
  } catch { /* Cortex is off or has no Reflex: the message is handled as usual */ }
}

const PENDING_MS = 5 * 60 * 1000;
const inVietnamese = (text) => /[à-ỹđ]/i.test(text);

// "name=An; email=a@b.co" names each field; a Reflex with one field takes the
// whole text. The gate rejects anything missing, extra or badly formed.
function parseFields(rest, fields) {
  if (fields.length === 1 && !new RegExp(`^${fields[0].name}\\s*=`, 'i').test(rest)) return { [fields[0].name]: rest };
  const entries = rest.split(';').map((part) => part.trim()).filter(Boolean).map((part) => {
    const at = part.indexOf('=');
    return at < 0 ? [part, ''] : [part.slice(0, at).trim().toLowerCase(), part.slice(at + 1).trim()];
  });
  return Object.fromEntries(entries);
}

function createReflexClient({ file, fetchImpl = fetch }) {
  return async function request({ query, body }) {
    const { url, token } = JSON.parse(fs.readFileSync(file, 'utf8'));
    // The token is only ever sent to this computer.
    if (!['127.0.0.1', 'localhost', '[::1]'].includes(new URL(url).hostname)) throw new Error('not local');
    const response = await fetchImpl(query ? `${url}?${new URLSearchParams(query)}` : url, {
      method: body ? 'POST' : 'GET',
      headers: { [TOKEN_HEADER]: token, ...(body ? { 'content-type': 'application/json' } : {}) },
      body: body ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(body ? 100000 : 5000),
    });
    const value = await response.json().catch(() => ({}));
    if (!response.ok) throw Object.assign(new Error(value.error || `HTTP ${response.status}`), { fromCortex: true });
    return value;
  };
}

const fieldHint = (fields) => fields.map((field) => `${field.name}=…`).join('; ');

// The reply to send, or null to treat the message as ordinary chat: a stranger
// with nothing open to them is not told that the command exists.
// `pending` holds, per contact, the run that is waiting for a yes.
async function handleReflexCommand({ command, phone, request, contact = '', text = '', pending = new Map(), now = Date.now() }) {
  const who = { channel: 'whatsapp', from: phone ? `+${phone}` : '' };
  try {
    const { level, workspaces = [] } = await request({ query: who });
    const owner = level === 'trusted';
    if (command.index === null && command.rest) {
      const named = namedIn(command.rest, workspaces);
      if (named) command = { ...command, ...named, mention: command.run ? command.mention : false };
    }
    if ((command.mention || command.confirm) && !owner) return null;
    if (command.confirm) {
      const wanted = pending.get(contact);
      pending.delete(contact);
      if (!wanted || now - wanted.at > PENDING_MS) return null;
      const found = workspaces.find((item) => item.id === wanted.id);
      if (!found) return 'That Reflex is not available any more.';
      await request({ body: { ...who, workspaceId: found.id, instruction: wanted.instruction } });
      return wanted.vietnamese ? `Đã nhận, ${found.name} đang chạy. Kết quả xem trong Cortex.` : `${found.name} has been accepted and is starting.`;
    }
    if (command.run) {
      const index = command.index ?? (workspaces.length === 1 ? 0 : null);
      const found = index === null ? null : workspaces[index];
      if (found) {
        const vietnamese = inVietnamese(text);
        pending.set(contact, { id: found.id, instruction: command.rest, at: now, vietnamese });
        if (vietnamese) return `Chạy "${found.name}"${command.rest ? ` với yêu cầu: "${command.rest}"` : ' theo cấu hình sẵn'}? Trả lời "ok" để chạy.`;
        return `Run "${found.name}"${command.rest ? ` with: "${command.rest}"` : ' as configured'}? Reply "ok" to run it.`;
      }
    }
    if (!workspaces.length) return owner ? 'There is no Reflex that is switched on.' : null;
    if (command.index === null || command.mention) {
      return [
        ...workspaces.map((item, index) => `${index + 1}. ${item.name}${owner ? '' : ` (${fieldHint(item.fields)})`}`),
        owner ? 'Send /reflex <number>, with your own instruction after it if you like.' : 'Send /reflex <number> followed by those details.',
      ].join('\n');
    }
    const workspace = workspaces[command.index];
    if (!workspace) return 'There is no Reflex with that number. Send /reflex to see the list.';
    if (!owner && !command.rest) return `Send /reflex ${command.index + 1} ${fieldHint(workspace.fields)}`;
    const result = await request({ body: {
      ...who,
      workspaceId: workspace.id,
      ...(owner ? { instruction: command.rest } : { fields: parseFields(command.rest, workspace.fields) }),
    } });
    return owner ? `${workspace.name} has been accepted and is starting.` : result.reply;
  } catch (error) {
    // Cortex's own messages are safe to show; anything else is not.
    if (error.fromCortex) return error.message;
    // Never leave a command to the AI: it could answer as if the run happened.
    return inVietnamese(text) || command.confirm
      ? 'Không kết nối được Reflex, chưa có gì được chạy. Hãy kiểm tra Cortex đang mở.'
      : 'Reflex cannot be reached, so nothing was run. Check that Cortex is open.';
  }
}

module.exports = { createReflexClient, handleReflexCommand, parseReflexBatch, parseReflexCommand, reportReflexEvent };
