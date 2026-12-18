import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

// Hash-chained audit log (PLAN.md step 8, opendesk shape, MIT). Every line
// carries the sha256 of the previous line's hash plus its own canonical
// body, so deleting or editing a line breaks verification. Readers that
// only parse JSON fields keep working: the chain lives in two extra fields.

const TAIL_BYTES = 64 * 1024;

function canonicalize(entry) {
  const keys = Object.keys(entry).filter((key) => key !== 'prevHash' && key !== 'hash').sort();
  return JSON.stringify(keys.map((key) => [key, entry[key]]));
}

function chainHash(previousHash, canonicalBody) {
  return createHash('sha256').update(`${previousHash}\n${canonicalBody}`).digest('hex');
}

function readLastHash(logPath) {
  let stat = null;
  try {
    stat = fs.statSync(logPath);
  } catch {
    return 'GENESIS';
  }
  if (stat.size === 0) return 'GENESIS';
  const fd = fs.openSync(logPath, 'r');
  try {
    const start = Math.max(0, stat.size - TAIL_BYTES);
    const buf = Buffer.alloc(stat.size - start);
    fs.readSync(fd, buf, 0, buf.length, start);
    const lines = buf.toString('utf8').split('\n').filter((line) => line.trim().length > 0);
    if (lines.length === 0) return 'GENESIS';
    try {
      const last = JSON.parse(lines[lines.length - 1]);
      return typeof last.hash === 'string' && last.hash.length > 0 ? last.hash : 'GENESIS';
    } catch {
      return 'BROKEN';
    }
  } finally {
    fs.closeSync(fd);
  }
}

// Last hash this process wrote per log, with the file size right after that
// write. While the size still matches nothing else appended (another MCP
// process or a manual edit would change it), so the tail read is skipped and
// the chain stays correct across writers.
const lastWrite = new Map();

export function appendChainedLine(logPath, entry) {
  let previousHash;
  let size = -1;
  try { size = fs.statSync(logPath).size; } catch { size = -1; }
  const cached = lastWrite.get(logPath);
  if (cached && size >= 0 && cached.size === size) previousHash = cached.hash;
  else previousHash = readLastHash(logPath);
  const body = canonicalize({ ...entry });
  const hash = chainHash(previousHash, body);
  const line = JSON.stringify({ ...entry, prevHash: previousHash, hash });
  fs.mkdirSync(path.dirname(logPath), { recursive: true });
  fs.appendFileSync(logPath, `${line}\n`);
  try { lastWrite.set(logPath, { hash, size: fs.statSync(logPath).size }); } catch { lastWrite.delete(logPath); }
  return line;
}

/** Milliseconds from a start timestamp to now (default), floored at zero. */
export function elapsedMs(startedAt, now = Date.now()) {
  const delta = Number(now) - Number(startedAt);
  return Number.isFinite(delta) ? Math.max(0, Math.floor(delta)) : 0;
}

export function verifyChain(logPath) {
  let raw = '';
  try {
    raw = fs.readFileSync(logPath, 'utf8');
  } catch {
    return { ok: true, lines: 0 };
  }
  const lines = raw.split('\n').filter((line) => line.trim().length > 0);
  let previousHash = 'GENESIS';
  for (let index = 0; index < lines.length; index++) {
    let entry = null;
    try {
      entry = JSON.parse(lines[index]);
    } catch {
      return { ok: false, brokenAt: index };
    }
    if (entry.prevHash !== previousHash) return { ok: false, brokenAt: index };
    if (entry.hash !== chainHash(previousHash, canonicalize(entry))) return { ok: false, brokenAt: index };
    previousHash = entry.hash;
  }
  return { ok: true, lines: lines.length };
}
