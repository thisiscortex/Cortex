#!/usr/bin/env python3
"""
Upload a local file to the ChatGPT backend so it can be attached to a send.

Mirrors codex_send.py: the same plaintext ChatGPT-auth token from
~/.codex/auth.json, the same Android app host (android.chat.openai.com) and
headers — that host isn't behind Cloudflare Turnstile, so a plain authed HTTP
call works with no browser.

The upload is the standard ChatGPT three-step dance:
  1. POST /backend-api/files          — register the file, get a blob upload_url
  2. PUT  <upload_url>                 — stream the bytes to Azure blob storage
  3. POST /backend-api/files/{id}/uploaded — mark it complete

Input  (stdin JSON):  {"file_path": "...", "file_name": "...", "content_type": "..."}
Output (stdout JSON):  {"file_id","name","mime_type","size","is_image","width","height"}
                       | {"error": "..."}
"""
import sys, os, json, struct, uuid, urllib.request, urllib.error

BASE = "https://android.chat.openai.com"
USER_AGENT = "ChatGPT/1.2026.160 (Android 16; sdk_gphone64_arm64; build 2616021)"
AUTH_FILE = os.path.expanduser("~/.codex/auth.json")
DEVICE_FILE = os.path.expanduser("~/.codex-sessions-device-id")


def fail(msg):
    print(json.dumps({"error": msg}))
    sys.exit(0)


def device_id():
    try:
        with open(DEVICE_FILE) as f:
            v = f.read().strip()
            if v:
                return v
    except FileNotFoundError:
        pass
    v = str(uuid.uuid4())
    try:
        fd = os.open(DEVICE_FILE, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600)
        os.write(fd, v.encode())
        os.close(fd)
    except OSError:
        pass
    return v


def load_token():
    try:
        auth = json.load(open(AUTH_FILE))
    except FileNotFoundError:
        fail(f"Codex auth file not found at {AUTH_FILE}. Is Codex logged in (run `codex`)?")
    except Exception as e:
        fail(f"Could not read {AUTH_FILE}: {e}")
    tok = (auth.get("tokens") or {}).get("access_token")
    acc = (auth.get("tokens") or {}).get("account_id") or ""
    if not tok:
        fail("No access token in ~/.codex/auth.json (API-key auth, or not logged in with ChatGPT?).")
    return tok, acc


TOKEN, ACCOUNT = load_token()
DEVICE = device_id()


def headers(target_path, extra=None):
    h = {
        "User-Agent": USER_AGENT,
        "Authorization": f"Bearer {TOKEN}",
        "oai-package-name": "com.openai.chatgpt",
        "oai-client-type": "android",
        "oai-device-id": DEVICE,
        "x-device-tier": "entry",
        "chatgpt-residency-region": "no_constraint",
        "x-openai-target-path": target_path,
        "Accept-Language": "en-US,en;q=0.9",
    }
    if ACCOUNT:
        h["chatgpt-account-id"] = ACCOUNT
    if extra:
        h.update(extra)
    return h


def http_json(path, method="GET", body=None, timeout=60):
    data = json.dumps(body).encode() if body is not None else None
    extra = {"Accept": "application/json"}
    if data is not None:
        extra["Content-Type"] = "application/json"
    req = urllib.request.Request(f"{BASE}{path}", data=data, method=method, headers=headers(path, extra))
    try:
        with urllib.request.urlopen(req, timeout=timeout) as r:
            return json.loads(r.read().decode("utf-8"))
    except urllib.error.HTTPError as e:
        detail = e.read()[:300].decode("utf-8", "ignore")
        if e.code in (401, 403):
            fail("Token rejected (HTTP %d). Run `codex` once to refresh the login." % e.code)
        fail(f"HTTP {e.code} at {path}: {detail}")
    except Exception as e:
        fail(str(e))


def put_blob(url, data, content_type):
    """Stream the raw bytes to the blob upload_url. No OpenAI auth here — the SAS
    token is baked into the URL. The host (oaiusercontent.com) is Cloudflare-
    fronted and bans urllib's default UA with a 1010, so send the app User-Agent;
    the storage layer itself just needs the x-ms-blob-type header."""
    req = urllib.request.Request(
        url,
        data=data,
        method="PUT",
        headers={
            "User-Agent": USER_AGENT,
            "x-ms-blob-type": "BlockBlob",
            "x-ms-version": "2020-04-08",
            "Content-Type": content_type,
            "Content-Length": str(len(data)),
        },
    )
    try:
        with urllib.request.urlopen(req, timeout=120) as r:
            r.read()
    except urllib.error.HTTPError as e:
        detail = e.read()[:200].decode("utf-8", "ignore")
        fail(f"Blob upload failed HTTP {e.code}: {detail}")
    except Exception as e:
        fail(f"Blob upload failed: {e}")


def image_dimensions(data):
    """Best-effort width/height for the common photo formats, no dependencies.
    ChatGPT's image_asset_pointer wants pixel dimensions; (0,0) still uploads but
    renders worse, so sniff PNG/JPEG/GIF headers directly. Returns (w, h)."""
    try:
        # PNG: 8-byte signature, then IHDR with width/height as big-endian uint32.
        if data[:8] == b"\x89PNG\r\n\x1a\n":
            w, h = struct.unpack(">II", data[16:24])
            return int(w), int(h)
        # GIF: logical screen width/height are little-endian uint16 at offset 6.
        if data[:6] in (b"GIF87a", b"GIF89a"):
            w, h = struct.unpack("<HH", data[6:10])
            return int(w), int(h)
        # JPEG: walk the segment markers to the start-of-frame, which carries size.
        if data[:2] == b"\xff\xd8":
            i, n = 2, len(data)
            while i + 9 < n:
                if data[i] != 0xFF:
                    i += 1
                    continue
                marker = data[i + 1]
                if marker in (0xD8, 0xD9) or 0xD0 <= marker <= 0xD7:
                    i += 2
                    continue
                seg_len = struct.unpack(">H", data[i + 2:i + 4])[0]
                if marker in (0xC0, 0xC1, 0xC2, 0xC3, 0xC5, 0xC6, 0xC7,
                              0xC9, 0xCA, 0xCB, 0xCD, 0xCE, 0xCF):
                    h, w = struct.unpack(">HH", data[i + 5:i + 9])
                    return int(w), int(h)
                i += 2 + seg_len
    except Exception:
        pass
    return 0, 0


def main():
    try:
        params = json.load(sys.stdin)
    except Exception as e:
        fail(f"Failed to read params from stdin: {e}")

    file_path = params.get("file_path") or ""
    if not file_path or not os.path.isfile(file_path):
        fail(f"File not found: {file_path}")
    file_name = params.get("file_name") or os.path.basename(file_path)
    content_type = params.get("content_type") or "application/octet-stream"

    with open(file_path, "rb") as f:
        data = f.read()
    size = len(data)
    is_image = content_type.startswith("image/")
    width, height = image_dimensions(data) if is_image else (0, 0)

    # use_case routes server-side handling: images become vision input, other
    # files land in the "my files" store the model can read from.
    reg = http_json(
        "/backend-api/files",
        method="POST",
        body={
            "file_name": file_name,
            "file_size": size,
            "use_case": "multimodal" if is_image else "my_files",
            "timezone_offset_min": -420,
            "reset_rate_limits": False,
        },
    )
    file_id = reg.get("file_id")
    upload_url = reg.get("upload_url")
    if not file_id or not upload_url:
        fail(f"Upload registration returned no upload_url: {json.dumps(reg)[:300]}")

    put_blob(upload_url, data, content_type)

    done = http_json(f"/backend-api/files/{file_id}/uploaded", method="POST", body={})
    if done.get("status") and done.get("status") != "success":
        fail(f"File finalize failed: {json.dumps(done)[:300]}")

    print(json.dumps({
        "file_id": file_id,
        "name": file_name,
        "mime_type": content_type,
        "size": size,
        "is_image": is_image,
        "width": width,
        "height": height,
    }))


if __name__ == "__main__":
    main()
