#!/usr/bin/env python3
"""Output the Codex desktop app's openai.com / chatgpt.com cookies as JSON.

Mirrors claude_cookies.py, but for the Codex desktop app (a Chromium/Electron
app). Supports macOS (AES-CBC via Keychain) and Windows (AES-GCM via DPAPI +
Local State).

Pass --header to print a single "name=value; …" Cookie header string instead of
the JSON dict.
"""
import sqlite3, subprocess, hashlib, os, sys, json, re, shutil, tempfile, platform

IS_WINDOWS = platform.system() == 'Windows'

# ── Platform-specific paths ─────────────────────────────────────────────────
if IS_WINDOWS:
    _APPDATA = os.environ.get('APPDATA') or os.path.join(os.path.expanduser('~'), 'AppData', 'Roaming')
    _CODEX_DIR = os.path.join(_APPDATA, 'Codex')
    DB = next(
        (p for p in [
            os.path.join(_CODEX_DIR, 'Network', 'Cookies'),
            os.path.join(_CODEX_DIR, 'Cookies'),
        ] if os.path.exists(p)),
        os.path.join(_CODEX_DIR, 'Network', 'Cookies'),
    )
    LOCAL_STATE = os.path.join(_CODEX_DIR, 'Local State')
else:
    DB = os.path.expanduser('~/Library/Application Support/Codex/Cookies')

SAFE_STORAGE = 'Codex Safe Storage'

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
    r = subprocess.run(['security', 'find-generic-password', '-ws', SAFE_STORAGE],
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
    # Newer Chromium prepends a 32-bit/SHA prefix; skip to first printable run.
    m = re.search(rb'[\x20-\x7e]{4,}', plaintext)
    if not m:
        return None
    result = plaintext[m.start():].decode('utf-8', 'ignore')
    return re.sub(r'^[^a-zA-Z0-9_\-]+', '', result)


# ── Windows: DPAPI unwrap + AES-256-GCM ────────────────────────────────────

def win_get_aes_key():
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
        if blob[:5] == b'DPAPI':
            blob = blob[5:]
        return _dpapi_decrypt(blob)
    except Exception:
        return None


def _dpapi_decrypt(data):
    try:
        import win32crypt  # type: ignore
        key, _ = win32crypt.CryptUnprotectData(data, None, None, None, 0)
        return key
    except ImportError:
        pass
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
    try:
        from cryptography.hazmat.primitives.ciphers.aead import AESGCM
    except ImportError:
        return None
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
        'Codex desktop cookie store not found at %s. '
        'Is the Codex app installed and signed in?' % DB
    )

tmp = tempfile.mktemp(suffix='.sqlite')
try:
    shutil.copy2(DB, tmp)
    conn = sqlite3.connect(tmp)
    rows = conn.execute(
        "SELECT host_key, name, value, encrypted_value FROM cookies "
        "WHERE host_key LIKE '%openai.com' OR host_key LIKE '%chatgpt.com'"
    ).fetchall()
    conn.close()
except Exception as e:
    fail(str(e))
finally:
    try:
        os.unlink(tmp)
    except OSError:
        pass

needs_decrypt = any(enc and not val for (_h, _n, val, enc) in rows)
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
            'Try re-opening the Codex app.' % LOCAL_STATE
        )
    for _host, name, val, enc in rows:
        if val:
            cookies[name] = val
        elif enc:
            decrypted = win_decrypt(bytes(enc), aes_key)
            if decrypted:
                cookies[name] = decrypted
else:
    pw = None
    for _host, name, val, enc in rows:
        if val:
            cookies[name] = val
        elif enc:
            if pw is None:
                pw = mac_get_pw()
                if pw is None:
                    fail(
                        "Could not read the '%s' key from the Keychain. "
                        'Open the Codex app, then allow Keychain access when prompted.' % SAFE_STORAGE
                    )
            decrypted = mac_decrypt(bytes(enc), pw)
            if decrypted:
                cookies[name] = decrypted

if '--header' in sys.argv:
    print('; '.join('%s=%s' % (k, v) for k, v in cookies.items()))
else:
    print(json.dumps(cookies))
