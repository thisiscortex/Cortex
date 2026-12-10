#!/usr/bin/env python3
"""
Fetch an image attached to a ChatGPT conversation and return it base64-encoded so
the Node server can proxy it into the transcript. Same plaintext token + Android
host as codex_send.py / codex_upload.py.

Two hops: the file id resolves to a short-lived download_url
(/backend-api/files/{id}/download), which is a chatgpt.com estuary URL that
streams the bytes — gated by the Bearer token, so the browser can't load it
directly. urllib's default UA is Cloudflare-banned (1010), so send the app UA.

Input  (stdin JSON):  {"file_id": "file_..."}
Output (stdout JSON):  {"contentType": "image/png", "dataB64": "..."} | {"error": "..."}
"""
import sys, os, json, base64, uuid, urllib.request, urllib.error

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
    return str(uuid.uuid4())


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
        "x-openai-target-path": target_path,
        "Accept-Language": "en-US,en;q=0.9",
    }
    if ACCOUNT:
        h["chatgpt-account-id"] = ACCOUNT
    if extra:
        h.update(extra)
    return h


def http_json(path, timeout=30):
    req = urllib.request.Request(f"{BASE}{path}", method="GET",
                                 headers=headers(path, {"Accept": "application/json"}))
    try:
        with urllib.request.urlopen(req, timeout=timeout) as r:
            return json.loads(r.read().decode("utf-8"))
    except urllib.error.HTTPError as e:
        detail = e.read()[:200].decode("utf-8", "ignore")
        if e.code in (401, 403):
            fail("Token rejected (HTTP %d). Run `codex` once to refresh the login." % e.code)
        fail(f"HTTP {e.code} at {path}: {detail}")
    except Exception as e:
        fail(str(e))


def main():
    try:
        params = json.load(sys.stdin)
    except Exception as e:
        fail(f"Failed to read params from stdin: {e}")

    file_id = (params.get("file_id") or "").strip()
    if not file_id:
        fail("file_id is required")

    meta = http_json(f"/backend-api/files/{file_id}/download")
    download_url = meta.get("download_url")
    if not download_url:
        fail(f"No download_url for {file_id}: {json.dumps(meta)[:200]}")
    fallback_ct = meta.get("mime_type") or "application/octet-stream"

    # The estuary stream is gated by the Bearer token; the UA dodges Cloudflare.
    req = urllib.request.Request(download_url, method="GET", headers={
        "User-Agent": USER_AGENT,
        "Authorization": f"Bearer {TOKEN}",
        **({"chatgpt-account-id": ACCOUNT} if ACCOUNT else {}),
        "Accept": "image/*,*/*;q=0.8",
    })
    try:
        with urllib.request.urlopen(req, timeout=60) as r:
            content = r.read()
            content_type = r.headers.get("content-type") or fallback_ct
    except urllib.error.HTTPError as e:
        fail(f"Download failed HTTP {e.code}: {e.read()[:200].decode('utf-8','ignore')}")
    except Exception as e:
        fail(f"Download failed: {e}")

    print(json.dumps({
        "contentType": content_type,
        "dataB64": base64.b64encode(content).decode("ascii"),
    }))


if __name__ == "__main__":
    main()
