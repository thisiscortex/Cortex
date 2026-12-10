#!/usr/bin/env python3
"""
Transcribe a local audio file through ChatGPT's private transcription endpoint.

Input  (stdin JSON): {"file_path","file_name","content_type","language","duration_ms"}
Output (stdout JSON): {"text": "..."} | {"error": "..."}

Auth matches the existing Codex/ChatGPT bridge: the plaintext ChatGPT OAuth
token stored by Codex CLI in ~/.codex/auth.json. No copied browser credentials
or cookies are used.
"""
import json
import os
import sys
import uuid
import urllib.error
import urllib.request

WEB_BASE = "https://chatgpt.com"
ANDROID_BASE = "https://android.chat.openai.com"
ANDROID_UA = "ChatGPT/1.2026.160 (Android 16; sdk_gphone64_arm64; build 2616021)"
WEB_UA = (
    "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) "
    "AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36"
)
AUTH_FILE = os.path.expanduser("~/.codex/auth.json")
DEVICE_FILE = os.path.expanduser("~/.codex-sessions-device-id")
TARGET_PATH = "/backend-api/transcribe"


def fail(msg):
    print(json.dumps({"error": msg}))
    sys.exit(0)


def device_id():
    try:
        with open(DEVICE_FILE) as f:
            value = f.read().strip()
            if value:
                return value
    except FileNotFoundError:
        pass
    value = str(uuid.uuid4())
    try:
        fd = os.open(DEVICE_FILE, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600)
        os.write(fd, value.encode())
        os.close(fd)
    except OSError:
        pass
    return value


def load_token():
    try:
        auth = json.load(open(AUTH_FILE))
    except FileNotFoundError:
        fail(f"Codex auth file not found at {AUTH_FILE}. Is Codex logged in (run `codex`)?")
    except Exception as e:
        fail(f"Could not read {AUTH_FILE}: {e}")
    token = (auth.get("tokens") or {}).get("access_token")
    account = (auth.get("tokens") or {}).get("account_id") or ""
    if not token:
        fail("No access token in ~/.codex/auth.json (API-key auth, or not logged in with ChatGPT?).")
    return token, account


def multipart_body(fields, file_field, file_name, content_type, data):
    boundary = "----CortexVoice" + uuid.uuid4().hex
    chunks = []
    for name, value in fields.items():
        if value is None or value == "":
            continue
        chunks.extend([
            f"--{boundary}\r\n".encode(),
            f'Content-Disposition: form-data; name="{name}"\r\n\r\n'.encode(),
            str(value).encode(),
            b"\r\n",
        ])
    chunks.extend([
        f"--{boundary}\r\n".encode(),
        (
            f'Content-Disposition: form-data; name="{file_field}"; '
            f'filename="{os.path.basename(file_name)}"\r\n'
        ).encode(),
        f"Content-Type: {content_type}\r\n\r\n".encode(),
        data,
        b"\r\n",
        f"--{boundary}--\r\n".encode(),
    ])
    return boundary, b"".join(chunks)


def parse_text(raw):
    try:
        payload = json.loads(raw)
    except Exception:
        text = raw.strip()
        return text if text and not text.startswith("<") else ""
    if isinstance(payload, str):
        return payload.strip()
    if not isinstance(payload, dict):
        return ""
    for key in ("text", "transcript", "transcription"):
        value = payload.get(key)
        if isinstance(value, str) and value.strip():
            return value.strip()
    data = payload.get("data")
    if isinstance(data, dict):
        for key in ("text", "transcript", "transcription"):
            value = data.get(key)
            if isinstance(value, str) and value.strip():
                return value.strip()
    return ""


def blocked(status, body):
    lower = (body or "").lower()
    return (
        status in (401, 403, 429)
        or "<html" in lower
        or "cloudflare" in lower
        or "turnstile" in lower
    )


def web_transcribe(token, account, boundary, body, language):
    try:
        import tls_client
    except ImportError as e:
        return None, f"tls-client unavailable: {e}", True

    session = tls_client.Session(client_identifier="chrome_120", random_tls_extension_order=True)
    headers = {
        "accept": "*/*",
        "accept-language": "en-US,en;q=0.9",
        "authorization": f"Bearer {token}",
        "content-type": f"multipart/form-data; boundary={boundary}",
        "oai-language": language or "en-US",
        "origin": "https://chatgpt.com",
        "referer": "https://chatgpt.com/",
        "sec-ch-ua": '"Google Chrome";v="120", "Chromium";v="120", "Not)A;Brand";v="24"',
        "sec-ch-ua-mobile": "?0",
        "sec-ch-ua-platform": '"macOS"',
        "sec-fetch-dest": "empty",
        "sec-fetch-mode": "cors",
        "sec-fetch-site": "same-origin",
        "user-agent": WEB_UA,
        "x-openai-target-path": TARGET_PATH,
        "x-openai-target-route": TARGET_PATH,
    }
    if account:
        headers["chatgpt-account-id"] = account
    try:
        resp = session.post(f"{WEB_BASE}{TARGET_PATH}", headers=headers, data=body, timeout_seconds=90)
    except Exception as e:
        return None, str(e), True
    text = resp.text or ""
    if blocked(resp.status_code, text):
        return None, f"web endpoint blocked HTTP {resp.status_code}", True
    if resp.status_code < 200 or resp.status_code >= 300:
        return None, f"web endpoint HTTP {resp.status_code}: {text[:300]}", False
    parsed = parse_text(text)
    if not parsed:
        return "", "", False
    return parsed, "", False


def android_transcribe(token, account, device, boundary, body, language):
    headers = {
        "User-Agent": ANDROID_UA,
        "Authorization": f"Bearer {token}",
        "Content-Type": f"multipart/form-data; boundary={boundary}",
        "Accept": "application/json,*/*",
        "Accept-Language": "en-US,en;q=0.9",
        "oai-package-name": "com.openai.chatgpt",
        "oai-client-type": "android",
        "oai-device-id": device,
        "oai-language": language or "en-US",
        "x-device-tier": "entry",
        "chatgpt-residency-region": "no_constraint",
        "x-openai-target-path": TARGET_PATH,
    }
    if account:
        headers["chatgpt-account-id"] = account
    req = urllib.request.Request(
        f"{ANDROID_BASE}{TARGET_PATH}",
        data=body,
        method="POST",
        headers=headers,
    )
    try:
        with urllib.request.urlopen(req, timeout=90) as resp:
            raw = resp.read().decode("utf-8", "ignore")
    except urllib.error.HTTPError as e:
        detail = e.read()[:300].decode("utf-8", "ignore")
        if e.code in (401, 403):
            fail("Token rejected (HTTP %d). Run `codex` once to refresh the login." % e.code)
        fail(f"Android transcription HTTP {e.code}: {detail}")
    except Exception as e:
        fail(f"Android transcription failed: {e}")
    parsed = parse_text(raw)
    if not parsed:
        return ""
    return parsed


def main():
    try:
        params = json.load(sys.stdin)
    except Exception as e:
        fail(f"Failed to read params from stdin: {e}")

    file_path = params.get("file_path") or ""
    if not file_path or not os.path.isfile(file_path):
        fail(f"File not found: {file_path}")
    file_name = params.get("file_name") or os.path.basename(file_path)
    content_type = params.get("content_type") or "audio/webm"
    language = params.get("language") or ""
    duration_ms = params.get("duration_ms") or 0

    with open(file_path, "rb") as f:
        data = f.read()
    if not data:
        fail("Audio file is empty")

    token, account = load_token()
    boundary, body = multipart_body(
        {
            "language": language,
            "duration_ms": int(duration_ms) if duration_ms else "",
        },
        "file",
        file_name,
        content_type,
        data,
    )

    text, web_error, retry = web_transcribe(token, account, boundary, body, language)
    if text:
        print(json.dumps({"text": text}))
        return
    if not retry and web_error:
        fail(web_error)

    text = android_transcribe(token, account, device_id(), boundary, body, language)
    print(json.dumps({"text": text}))


if __name__ == "__main__":
    main()
