/**
 * Windows cookie extractor for claude.ai — no Python required.
 * Run with: bun scripts/claude_cookies_win.mjs
 * Uses bun:sqlite and PowerShell for DPAPI decryption.
 * Output: {cookies, expiresAt}, or {"error": "..."}.
 */
import { Database } from 'bun:sqlite';
import { execFileSync } from 'node:child_process';
import { existsSync, copyFileSync, unlinkSync, readFileSync, statSync, readdirSync } from 'node:fs';
import { tmpdir, homedir } from 'node:os';
import { join } from 'node:path';
import { createDecipheriv, createHash } from 'node:crypto';

const APPDATA = process.env.APPDATA || join(homedir(), 'AppData', 'Roaming');
const LOCALAPPDATA = process.env.LOCALAPPDATA || join(homedir(), 'AppData', 'Local');

function fail(msg) {
  process.stdout.write(JSON.stringify({ error: msg }) + '\n');
  process.exit(1);
}

// Resolve Claude Desktop's "Roaming\Claude" data dir. Claude Desktop ships as an
// MSIX/Store package, so %APPDATA%\Claude is a redirect into the package
// container; prefer the real LocalCache path so file ops (incl. the VSS copy)
// target the actual file rather than the reparse point.
function resolveClaudeDir() {
  try {
    const pkgRoot = join(LOCALAPPDATA, 'Packages');
    for (const pkg of readdirSync(pkgRoot)) {
      if (!/^Claude_/i.test(pkg)) continue;
      const cand = join(pkgRoot, pkg, 'LocalCache', 'Roaming', 'Claude');
      if (existsSync(cand)) return cand;
    }
  } catch {
    /* not packaged */
  }
  return join(APPDATA, 'Claude');
}

const CLAUDE_DIR = resolveClaudeDir();
const LOCAL_STATE = join(CLAUDE_DIR, 'Local State');

// Find the cookie DB — newer Claude Desktop uses Network\Cookies, older uses Cookies.
const DB_CANDIDATES = [
  join(CLAUDE_DIR, 'Network', 'Cookies'),
  join(CLAUDE_DIR, 'Cookies'),
];

const DB = DB_CANDIDATES.find((p) => existsSync(p)) ?? null;
if (!DB) {
  fail(
    `Claude Desktop cookie store not found (checked: ${DB_CANDIDATES.join(', ')}). ` +
    'Is Claude Desktop installed and signed in?'
  );
}

function getAesKey() {
  if (!existsSync(LOCAL_STATE)) return null;
  try {
    const ls = JSON.parse(readFileSync(LOCAL_STATE, 'utf8'));
    const b64 = ls?.os_crypt?.encrypted_key;
    if (!b64) return null;
    let blob = Buffer.from(b64, 'base64');
    // Strip the 5-byte "DPAPI" prefix Chrome adds before the DPAPI blob.
    if (blob.slice(0, 5).toString() === 'DPAPI') blob = blob.slice(5);
    // Use PowerShell to call CryptUnprotectData (DPAPI). The ProtectedData type
    // lives in the System.Security assembly, which isn't loaded by default in
    // Windows PowerShell 5.1 — load it explicitly first.
    const ps =
      `Add-Type -AssemblyName System.Security; ` +
      `[Convert]::ToBase64String([System.Security.Cryptography.ProtectedData]::Unprotect(` +
      `[Convert]::FromBase64String('${blob.toString('base64')}'), $null, 'CurrentUser'))`;
    const result = execFileSync(
      'powershell',
      ['-NoProfile', '-NonInteractive', '-Command', ps],
      { encoding: 'utf8', timeout: 10000 }
    ).trim();
    return Buffer.from(result, 'base64');
  } catch {
    return null;
  }
}

function winDecrypt(encBytes, aesKey, hostKey) {
  try {
    // bun:sqlite returns BLOBs as Uint8Array — normalize to Buffer.
    let enc = Buffer.from(encBytes);
    // Strip 3-byte version prefix (v10 or v20).
    if (enc.slice(0, 3).toString() === 'v10' || enc.slice(0, 3).toString() === 'v20') {
      enc = enc.slice(3);
    }
    const nonce = enc.slice(0, 12);
    const tag = enc.slice(enc.length - 16);
    const ciphertext = enc.slice(12, enc.length - 16);
    const decipher = createDecipheriv('aes-256-gcm', aesKey, nonce);
    decipher.setAuthTag(tag);
    const plain = Buffer.concat([decipher.update(ciphertext), decipher.final()]);
    // Chromium ≥ v118 prepends the SHA-256 of the cookie's host_key to the
    // plaintext before encrypting. Strip it only when it actually matches, so
    // older databases (and other platforms) that omit it still decode.
    if (hostKey && plain.length >= 32) {
      const expected = createHash('sha256').update(hostKey).digest();
      if (plain.slice(0, 32).equals(expected)) {
        return plain.slice(32).toString('utf8');
      }
    }
    return plain.toString('utf8');
  } catch {
    return null;
  }
}

// Open the cookie DB read-only at `path`; returns the cookie rows or throws.
function readRows(path) {
  const db = new Database(path, { readonly: true });
  try {
    return db.query(
      "SELECT name, value, encrypted_value, host_key, expires_utc FROM cookies WHERE host_key LIKE '%claude.ai'"
    ).all();
  } finally {
    db.close();
  }
}

// Produce a readable copy of the cookie DB and return its rows. Chromium holds
// Network\Cookies with an exclusive lock while Claude Desktop runs, so a plain
// copy/open fails (EBUSY / "unable to open database file"). We try cheapest
// first and escalate, stopping at the first strategy that yields rows.
function extractRows() {
  const errors = [];

  // 1) Plain copy then read — succeeds when Claude Desktop is closed.
  const tmp = join(tmpdir(), `claude_cookies_${Date.now()}.sqlite`);
  try {
    copyFileSync(DB, tmp);
    const rows = readRows(tmp);
    return rows;
  } catch (e) {
    errors.push('copy: ' + String(e).split('\n')[0]);
  } finally {
    try { unlinkSync(tmp); } catch {}
  }

  // 2) Direct read-only open of the original (some builds don't lock it).
  try {
    return readRows(DB);
  } catch (e) {
    errors.push('direct: ' + String(e).split('\n')[0]);
  }

  // 3) VSS snapshot copy via esentutl. Reads a locked file by snapshotting the
  //    volume — but the VSS subsystem needs admin, so try unelevated first,
  //    then escalate via a single UAC prompt (Start-Process -Verb RunAs).
  for (const elevated of [false, true]) {
    const out = join(tmpdir(), `claude_cookies_vss_${Date.now()}.sqlite`);
    try {
      vssCopy(DB, out, elevated);
      if (existsSync(out) && statSync(out).size > 0) {
        const rows = readRows(out);
        return rows;
      }
      errors.push(`vss(elevated=${elevated}): no output`);
    } catch (e) {
      errors.push(`vss(elevated=${elevated}): ` + String(e).split('\n')[0]);
    } finally {
      try { unlinkSync(out); } catch {}
    }
  }

  fail(
    'Could not read the Claude Desktop cookie database. Tried copy, direct read, ' +
    'and VSS snapshot (incl. elevated). As a fallback, close Claude Desktop briefly, ' +
    'open Chat in Cortex (cookies are cached until the Claude session expires, up to 30 days), then reopen Claude Desktop. ' +
    '[' + errors.join(' | ') + ']'
  );
}

// Copy a locked file using esentutl's VSS mode. When `elevated`, relaunch
// esentutl through a UAC prompt so the VSS subsystem can initialize.
function vssCopy(src, dst, elevated) {
  if (!elevated) {
    execFileSync('esentutl', ['/y', src, '/vss', '/d', dst], {
      stdio: ['ignore', 'ignore', 'ignore'],
      timeout: 20000,
    });
    return;
  }
  // Build the inner command as a single string; double-quote the paths.
  const inner = `esentutl /y "${src}" /vss /d "${dst}"`;
  const ps =
    `$p = Start-Process esentutl -Verb RunAs -WindowStyle Hidden ` +
    `-ArgumentList '/y','"${src}"','/vss','/d','"${dst}"' -PassThru -Wait; ` +
    `exit $p.ExitCode`;
  execFileSync('powershell', ['-NoProfile', '-NonInteractive', '-Command', ps], {
    stdio: ['ignore', 'ignore', 'ignore'],
    timeout: 60000,
  });
}

const rows = extractRows();

const needsDecrypt = rows.some(
  (r) => r.encrypted_value && r.encrypted_value.length > 0 && !r.value
);
const aesKey = needsDecrypt ? getAesKey() : null;
if (needsDecrypt && !aesKey) {
  fail(
    `Could not read the AES encryption key from ${LOCAL_STATE}. ` +
    'Try re-opening Claude Desktop.'
  );
}

const cookies = {};
for (const row of rows) {
  const { name, value, encrypted_value, host_key } = row;
  if (value) {
    cookies[name] = value;
  } else if (encrypted_value && encrypted_value.length > 0 && aesKey) {
    const dec = winDecrypt(encrypted_value, aesKey, host_key);
    if (dec) cookies[name] = dec;
  }
}
const sessionExpiry = rows.find((row) => row.name === 'sessionKey')?.expires_utc;
const expiresAt = sessionExpiry
  ? Math.floor(Number(sessionExpiry) / 1000 - 11644473600000)
  : null;
process.stdout.write(JSON.stringify({ cookies, expiresAt }) + '\n');
