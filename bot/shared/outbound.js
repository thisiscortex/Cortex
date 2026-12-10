const fs = require('fs');
const path = require('path');

// When the owner has an agent message someone first, that person's reply reaches
// the auto-reply with no idea what was sent. The worker keeps a short note per
// contact and puts it in front of that contact's next message, once.
const NOTES_FILE = '.outbound-notes.json';
const MAX_AGE_MS = 48 * 60 * 60 * 1000;
const MAX_NOTES = 200;
const MAX_TEXT = 600;

function read(root) {
  try {
    const parsed = JSON.parse(fs.readFileSync(path.join(root, NOTES_FILE), 'utf8'));
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {};
  } catch {
    return {};
  }
}

function write(root, notes) {
  const target = path.join(root, NOTES_FILE);
  const temp = `${target}.${process.pid}.tmp`;
  fs.writeFileSync(temp, JSON.stringify(notes), { mode: 0o600 });
  fs.renameSync(temp, target);
}

function recordOutbound(root, contactKey, text) {
  const notes = read(root);
  notes[contactKey] = { text: String(text).slice(0, MAX_TEXT), at: Date.now() };
  const keys = Object.keys(notes);
  if (keys.length > MAX_NOTES) {
    keys.sort((a, b) => notes[a].at - notes[b].at).slice(0, keys.length - MAX_NOTES).forEach((key) => delete notes[key]);
  }
  write(root, notes);
}

// Returns the message with the note in front (and forgets the note), or the
// message unchanged when there is no recent one.
function withOutboundNote(root, contactKey, body) {
  const notes = read(root);
  const note = notes[contactKey];
  if (!note) return body;
  delete notes[contactKey];
  try { write(root, notes); } catch { /* the note simply stays for the next message */ }
  if (!note.text || Date.now() - note.at > MAX_AGE_MS) return body;
  const when = new Date(note.at).toISOString();
  return `[Context for you, not from the sender: the account owner sent this person the following message at ${when} and their message below may be a reply to it: "${note.text}"]\n${body}`;
}

module.exports = { recordOutbound, withOutboundNote };
