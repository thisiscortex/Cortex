#!/usr/bin/env python3
"""Output all claude.ai cookies as JSON. Called by the Sessions UI server.

On any missing prerequisite this exits with a JSON {"error": ...} message
(rather than silently returning incomplete cookies), so the UI can show the real
cause instead of a misleading "is Claude Desktop logged in?".

Supports macOS (AES-CBC via Keychain) and Windows (AES-GCM via DPAPI + Local State).
"""
import sqlite3, subprocess, hashlib, os, sys, json, re, platform, shutil, tempfile

IS_WINDOWS = platform.system() == 'Windows'

# ── Platform-specific paths ─────────────────────────────────────────────────
if IS_WINDOWS:
    _APPDATA = os.environ.get('APPDATA') or os.path.join(os.path.expanduser('~'), 'AppData', 'Roaming')
    _CLAUDE_DIR = os.path.join(_APPDATA, 'Claude')
    # Electron/Chromium stores cookies at Network\Cookies (newer) or Cookies (older).
    DB = next(
        (p for p in [
            os.path.join(_CLAUDE_DIR, 'Network', 'Cookies'),
            os.path.join(_CLAUDE_DIR, 'Cookies'),
        ] if os.path.exists(p)),
        os.path.join(_CLAUDE_DIR, 'Network', 'Cookies'),  # default for error message
    )
    LOCAL_STATE = os.path.join(_CLAUDE_DIR, 'Local State')
else:
    DB = os.path.expanduser('~/Library/Application Support/Claude/Cookies')

try:
    from cryptography.hazmat.primitives.ciphers import Cipher, algorithms, modes
    from cryptography.hazmat.backends import default_backend
    HAS_CRYPTOGRAPHY = True
except ImportError:
    HAS_CRYPTOGRAPHY = False


def fail(message):
    print(json.dumps({'error': message}))
    sys.exit(1)


# ── macOS: AES-CBC with Keychain key ────────────────────────────────────────

def mac_get_pw():
    r = subprocess.run(['security', 'find-generic-password', '-ws', 'Claude Safe Storage'],
                       capture_output=True, text=True)
    if r.returncode == 0 and r.stdout.strip():
        return r.stdout.strip()
    return None


def mac_decrypt(enc_bytes, pw):
    key = hashlib.pbkdf2_hmac('sha1', pw.encode(), b'saltysalt', 1003, dklen=16)
    decryptor = Cipher(algorithms.AES(key), modes.CBC(b' ' * 16), default_backend()).decryptor()
    raw = decryptor.update(enc_bytes[3:]) + decryptor.finalize()
    pad = raw[-1]
    if not (1 <= pad <= 16):
        return None
    plaintext = raw[:-pad]
    m = re.search(rb'[\x20-\x7e]{30,}', plaintext)
    if not m:
        return None
    result = plaintext[m.start():].decode('utf-8')
    return re.sub(r'^[^a-zA-Z0-9]+', '', result)


# ── Windows: DPAPI unwrap + AES-256-GCM ────────────────────────────────────

def win_get_aes_key():
    """Read the AES-256 cookie encryption key from Chrome's Local State file."""
    if not os.path.exists(LOCAL_STATE):
        return None
    try:
        with open(LOCAL_STATE, 'r', encoding='utf-8') as f:
            ls = json.load(f)
        import base64
        b64 = ls.get('os_crypt', {}).get('encrypted_key', '')
        if not b64:
            return None
        blob = base64.b64decode(b64)
        # Strip the 5-byte "DPAPI" prefix that Chrome adds before the DPAPI blob.
        if blob[:5] == b'DPAPI':
            blob = blob[5:]
        return _dpapi_decrypt(blob)
    except Exception:
        return None


def _dpapi_decrypt(data):
    """Decrypt a DPAPI blob. Tries pywin32 first, falls back to ctypes."""
    try:
        import win32crypt  # type: ignore
        key, _ = win32crypt.CryptUnprotectData(data, None, None, None, 0)
        return key
    except ImportError:
        pass
    # ctypes fallback — no pywin32 required.
    import ctypes, ctypes.wintypes

    class BLOB(ctypes.Structure):
        _fields_ = [('cbData', ctypes.wintypes.DWORD), ('pbData', ctypes.POINTER(ctypes.c_byte))]

    buf = ctypes.create_string_buffer(data, len(data))
    blob_in = BLOB(len(data), buf)
    blob_out = BLOB()
    ok = ctypes.windll.crypt32.CryptUnprotectData(
        ctypes.byref(blob_in), None, None, None, None, 0, ctypes.byref(blob_out))
    if not ok:
        return None
    result = bytes(blob_out.pbData[: blob_out.cbData])
    ctypes.windll.kernel32.LocalFree(blob_out.pbData)
    return result


def win_decrypt(enc_bytes, aes_key):
    """Decrypt a v10/v20 Chrome cookie value with AES-256-GCM."""
    try:
        from cryptography.hazmat.primitives.ciphers.aead import AESGCM
    except ImportError:
        return None
    # Strip 3-byte version prefix (b'v10' or b'v20').
    if enc_bytes[:3] in (b'v10', b'v20'):
        enc_bytes = enc_bytes[3:]
    nonce, ciphertext = enc_bytes[:12], enc_bytes[12:]
    try:
        return AESGCM(aes_key).decrypt(nonce, ciphertext, None).decode('utf-8', errors='replace')
    except Exception:
        return None


# ── Main ────────────────────────────────────────────────────────────────────

if not os.path.exists(DB):
    fail(
        'Claude Desktop cookie store not found at %s. '
        'Is Claude Desktop installed and signed in?' % DB
    )

# Copy the DB before opening — Claude Desktop (and Electron generally) keeps the
# file locked/open; SQLite's WAL mode still allows concurrent readers, but a copy
# avoids any locking issues on Windows.
tmp = tempfile.mktemp(suffix='.sqlite')
try:
    shutil.copy2(DB, tmp)
    conn = sqlite3.connect(tmp)
    rows = conn.execute(
        "SELECT name, value, encrypted_value, expires_utc FROM cookies WHERE host_key LIKE '%claude.ai'"
    ).fetchall()
    conn.close()
except Exception as e:
    fail(str(e))
finally:
    try:
        os.unlink(tmp)
    except OSError:
        pass

needs_decrypt = any(enc and not val for (name, val, enc, expires_utc) in rows)
if needs_decrypt and not HAS_CRYPTOGRAPHY:
    fail(
        'cryptography not installed. Run: '
        + ('py -3 -m pip install cryptography' if IS_WINDOWS
           else 'python3 -m pip install cryptography --break-system-packages')
    )

cookies = {}
if IS_WINDOWS:
    aes_key = win_get_aes_key() if needs_decrypt else None
    if needs_decrypt and aes_key is None:
        fail(
            'Could not read the AES encryption key from %s. '
            'Try re-opening Claude Desktop.' % LOCAL_STATE
        )
    for name, val, enc, expires_utc in rows:
        if val:
            cookies[name] = val
        elif enc:
            decrypted = win_decrypt(bytes(enc), aes_key)
            if decrypted:
                cookies[name] = decrypted
else:
    pw = None
    for name, val, enc, expires_utc in rows:
        if val:
            cookies[name] = val
        elif enc:
            if pw is None:
                pw = mac_get_pw()
                if pw is None:
                    fail(
                        "Could not read the 'Claude Safe Storage' key from the Keychain. "
                        'Open Claude Desktop, then allow Keychain access when prompted.'
                    )
            decrypted = mac_decrypt(bytes(enc), pw)
            if decrypted:
                cookies[name] = decrypted

# Chromium timestamps are microseconds since 1601-01-01. Bound Cortex's cache
# by Claude's authentication cookie rather than an arbitrary short TTL.
session_expiry = next((expires_utc for name, val, enc, expires_utc in rows
                       if name == 'sessionKey' and expires_utc), None)
expires_at = int((session_expiry / 1_000_000 - 11_644_473_600) * 1000) \
    if session_expiry else None
print(json.dumps({'cookies': cookies, 'expiresAt': expires_at}))
