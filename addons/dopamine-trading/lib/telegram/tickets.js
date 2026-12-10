const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

function ensureDir(dir) {
  fs.mkdirSync(dir, { recursive: true });
  try {
    fs.chmodSync(dir, 0o775);
  } catch {}
}

function chmodFileIfPossible(file) {
  try {
    fs.chmodSync(file, 0o664);
  } catch {}
}

function defaultRunDir(skillDir) {
  return path.join(skillDir, 'run');
}

function ticketsPath(skillDir) {
  return path.join(defaultRunDir(skillDir), 'hl-tickets.json');
}

function actionsPath(skillDir) {
  return path.join(defaultRunDir(skillDir), 'telegram-actions.jsonl');
}

function inputsPath(skillDir) {
  return path.join(defaultRunDir(skillDir), 'telegram-inputs.json');
}

function inputKey(chatId, fromId) {
  return `${String(chatId || '')}:${String(fromId || '')}`;
}

function loadTickets(skillDir) {
  const file = ticketsPath(skillDir);
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch {
    return { tickets: {} };
  }
}

function loadInputs(skillDir) {
  const file = inputsPath(skillDir);
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch {
    return { inputs: {} };
  }
}

function saveInputs(skillDir, doc) {
  const file = inputsPath(skillDir);
  ensureDir(path.dirname(file));
  fs.writeFileSync(file, JSON.stringify(doc, null, 2) + '\n', 'utf8');
  chmodFileIfPossible(file);
}

function createInput(skillDir, chatId, fromId, input, options = {}) {
  const doc = loadInputs(skillDir);
  const key = inputKey(chatId, fromId);
  const ttlMs = Number(options.ttlMs || 5 * 60 * 1000);
  doc.inputs[key] = {
    key,
    chatId: chatId == null ? null : String(chatId),
    fromId: fromId == null ? null : String(fromId),
    status: 'pending',
    createdAt: Date.now(),
    expiresAt: Date.now() + ttlMs,
    input,
  };
  saveInputs(skillDir, doc);
  return doc.inputs[key];
}

function getInput(skillDir, chatId, fromId) {
  const doc = loadInputs(skillDir);
  return doc.inputs[inputKey(chatId, fromId)] || null;
}

function clearInput(skillDir, chatId, fromId) {
  const doc = loadInputs(skillDir);
  const key = inputKey(chatId, fromId);
  if (!doc.inputs[key]) return false;
  delete doc.inputs[key];
  saveInputs(skillDir, doc);
  return true;
}

function saveTickets(skillDir, doc) {
  const file = ticketsPath(skillDir);
  ensureDir(path.dirname(file));
  fs.writeFileSync(file, JSON.stringify(doc, null, 2) + '\n', 'utf8');
  chmodFileIfPossible(file);
}

function createTicket(skillDir, ticket, options = {}) {
  const doc = loadTickets(skillDir);
  const id = crypto.randomBytes(6).toString('hex');
  const ttlMs = Number(options.ttlMs || 10 * 60 * 1000);
  doc.tickets[id] = {
    id,
    status: 'pending',
    createdAt: Date.now(),
    expiresAt: Date.now() + ttlMs,
    ticket,
  };
  saveTickets(skillDir, doc);
  return doc.tickets[id];
}

function getTicket(skillDir, id) {
  const doc = loadTickets(skillDir);
  return doc.tickets[String(id || '')] || null;
}

function updateTicket(skillDir, id, patch) {
  const doc = loadTickets(skillDir);
  const current = doc.tickets[String(id || '')];
  if (!current) return null;
  doc.tickets[String(id)] = { ...current, ...patch, updatedAt: Date.now() };
  saveTickets(skillDir, doc);
  return doc.tickets[String(id)];
}

function appendAction(skillDir, action) {
  const file = actionsPath(skillDir);
  ensureDir(path.dirname(file));
  fs.appendFileSync(file, JSON.stringify({ ts: Date.now(), ...action }) + '\n', 'utf8');
  chmodFileIfPossible(file);
}

function consumeActions(skillDir) {
  const file = actionsPath(skillDir);
  if (!fs.existsSync(file)) return [];
  const raw = fs.readFileSync(file, 'utf8');
  fs.writeFileSync(file, '', 'utf8');
  chmodFileIfPossible(file);
  return raw
    .split(/\r?\n/)
    .filter(Boolean)
    .map((line) => {
      try {
        return JSON.parse(line);
      } catch {
        return { data: line };
      }
    });
}

function parseCallbackData(data) {
  const parts = String(data || '').split(':');
  if (parts[0] !== 'hl') return null;
  return {
    namespace: parts[0],
    action: parts[1] || '',
    id: parts[2] || '',
    rest: parts.slice(3),
  };
}

module.exports = {
  defaultRunDir,
  ticketsPath,
  actionsPath,
  inputsPath,
  loadTickets,
  saveTickets,
  loadInputs,
  saveInputs,
  createInput,
  getInput,
  clearInput,
  createTicket,
  getTicket,
  updateTicket,
  appendAction,
  consumeActions,
  parseCallbackData,
};
