/**
 * Claude Desktop's claude.ai cookies on macOS. Port of Cortex's
 * scripts/claude_cookies.py. Values are secrets: never log them.
 */
import { execFile } from 'node:child_process';
import { createDecipheriv, createHash, pbkdf2Sync } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const KEYCHAIN_SERVICE = 'Claude Safe Storage';

export const claudeCookieStore = (home = os.homedir()) =>
  path.join(home, 'Library', 'Application Support', 'Claude', 'Cookies');

const run = (command, args, timeout) => new Promise((resolve, reject) => {
  execFile(command, args, { timeout, maxBuffer: 4 * 1024 * 1024 }, (error, stdout) => {
    if (error) reject(error);
    else resolve(stdout);
  });
});

export function decryptCookie(encrypted, password, host) {
  const key = pbkdf2Sync(password, 'saltysalt', 1003, 16, 'sha1');
  const decipher = createDecipheriv('aes-128-cbc', key, Buffer.alloc(16, ' '));
  let plain = Buffer.concat([decipher.update(encrypted.subarray(3)), decipher.final()]);
  // Newer Chromium prefixes the value with a hash of the host it belongs to.
  const digest = createHash('sha256').update(host).digest();
  if (plain.length >= 32 && plain.subarray(0, 32).equals(digest)) plain = plain.subarray(32);
  return plain.toString('utf8');
}

/** May show the macOS Keychain prompt, so call it while the user is watching. */
export async function readClaudeCookies({ store = claudeCookieStore(), runCommand = run } = {}) {
  if (process.platform !== 'darwin') throw new Error('Claude voice is only supported on macOS.');
  if (!fs.existsSync(store)) throw new Error('Claude Desktop is not installed or has never signed in.');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'claude-voice-'));
  let rows;
  try {
    // Claude Desktop keeps the database open, so query a private copy.
    const copy = path.join(dir, 'cookies.sqlite');
    fs.copyFileSync(store, copy);
    fs.chmodSync(copy, 0o600);
    const out = await runCommand('/usr/bin/sqlite3', ['-json', copy,
      "SELECT name, host_key, value, hex(encrypted_value) AS encrypted FROM cookies WHERE host_key LIKE '%claude.ai'"], 15_000);
    rows = out.trim() ? JSON.parse(out) : [];
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
  let password = '';
  const cookies = {};
  for (const row of rows) {
    if (row.value) {
      cookies[row.name] = row.value;
      continue;
    }
    if (!row.encrypted) continue;
    if (!password) {
      // Two minutes: the first read waits for the user to answer the prompt.
      password = (await runCommand('/usr/bin/security', ['find-generic-password', '-w', '-s', KEYCHAIN_SERVICE], 120_000)
        .catch(() => { throw new Error('macOS did not allow reading the Claude login from the Keychain.'); })).trim();
    }
    try { cookies[row.name] = decryptCookie(Buffer.from(row.encrypted, 'hex'), password, row.host_key); } catch { /* one bad cookie */ }
  }
  if (!cookies.sessionKey || !cookies.lastActiveOrg) throw new Error('Claude Desktop is not signed in.');
  return cookies;
}
