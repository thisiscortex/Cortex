#!/usr/bin/env python3
"""
Send a message to a ChatGPT conversation via the **Android app's** backend
(android.chat.openai.com) and return the assistant's reply.

Why the Android host: the chatgpt.com web endpoint is gated by Cloudflare
Turnstile + a browser-only Sentinel VM, so a headless send there is impossible.
The Android API uses a different anti-abuse path that, for a ChatGPT-auth token,
requires only the sentinel chat-requirements token — no Turnstile, no
proof-of-work, no browser. Auth is the same plaintext token the Codex CLI stores
in ~/.codex/auth.json (also used by the read path).

Input  (stdin JSON):  {"conversation_id": "<id|null>", "message": "text",
                       "attachments": [{"file_id","name","mime_type","size",
                                        "is_image","width","height"}]}
Output (stdout JSON):  {"reply": "...", "conversation_id": "..."} | {"error": "..."}

Attachments must already be uploaded (see codex_upload.py); they're referenced
here by file_id — images become image_asset_pointer parts in a multimodal turn,
other files ride along in the message's attachment metadata.
"""
import sys, os, re, json, uuid, urllib.request, urllib.error

BASE = "https://android.chat.openai.com"
USER_AGENT = "ChatGPT/1.2026.160 (Android 16; sdk_gphone64_arm64; build 2616021)"
AUTH_FILE = os.path.expanduser("~/.codex/auth.json")
# Stable per-machine device id (the Android app uses one per install). A churning
# id would look suspicious; persist it once, owner-only.
DEVICE_FILE = os.path.expanduser("~/.codex-sessions-device-id")


# Set once params are parsed; switches fail()/output to the NDJSON stream form.
STREAM = False


def fail(msg):
    payload = {"type": "error", "error": msg} if STREAM else {"error": msg}
    print(json.dumps(payload), flush=True)
    sys.exit(0)


def _clean_safe(raw):
    # Remove complete citation spans; hold back an unclosed trailing opener
    # so its inner "filecite…" guts never flash on screen mid-stream.
    t = re.sub("\ue200.*?\ue201", "", raw, flags=re.S)
    return re.sub("\ue200.*$", "", t, flags=re.S)


def _clean_full(raw):
    # Final cleanup once the turn ends: spans, dangling opener, stray sentinels.
    t = re.sub("\ue200.*?\ue201", "", raw, flags=re.S)
    t = re.sub("\ue200.*$", "", t, flags=re.S)
    return re.sub("[\ue200-\ue202]", "", t).rstrip()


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
# Set from stdin for a chat opened from ChatGPT's Locked chats: the two headers the
# server needs on every /conversation call. Never logged or put in argv.
LOCKED = {}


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
    if LOCKED and "/conversation" in target_path:
        h.update(LOCKED)
    if extra:
        h.update(extra)
    return h


def http_json(path, method="GET", body=None, timeout=30):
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
        fail(f"HTTP {e.code}: {detail}")
    except Exception as e:
        fail(str(e))


def current_node(conversation_id):
    """Parent message id for threading into an existing conversation."""
    try:
        d = http_json(f"/backend-api/conversation/{conversation_id}", timeout=30)
        return d.get("current_node")
    except SystemExit:
        raise
    except Exception:
        return None


def main():
    try:
        params = json.load(sys.stdin)
    except Exception as e:
        fail(f"Failed to read params from stdin: {e}")

    conversation_id = params.get("conversation_id") or None
    message = (params.get("message") or "").strip()
    attachments = params.get("attachments") or []
    if not message and not attachments:
        fail("Empty message")

    global STREAM
    STREAM = bool(params.get("stream"))
    if params.get("locked_pin") and params.get("locked_project_id"):
        LOCKED["chatgpt-project-id"] = str(params["locked_project_id"])
        LOCKED["x-openai-locked-chats-pin"] = str(params["locked_pin"])

    def emit(obj):
        sys.stdout.write(json.dumps(obj) + "\n")
        sys.stdout.flush()

    # Default to a fast non-reasoning model: "auto" routes trivial prompts to a
    # GPT-5 *Thinking* model that ruminates for minutes, so a one-line reply can
    # take 150s+. The "instant" variant answers in seconds. Override with
    # CODEX_MODEL (e.g. gpt-5-5-thinking) when reasoning is actually wanted.
    model = params.get("model") or os.environ.get("CODEX_MODEL") or "gpt-5-5-instant"

    parent = current_node(conversation_id) if conversation_id else None

    # Sentinel token (Android: just {token}, no turnstile/pow).
    sentinel = http_json(
        "/backend-api/sentinel/chat-requirements", method="POST", body={}, timeout=30
    )
    sentinel_token = sentinel.get("token")

    # Images go inline as vision input: each becomes an image_asset_pointer part
    # ahead of the text, flipping the turn to multimodal_text. Every attachment
    # (image or not) is also listed in the message metadata so ChatGPT links it.
    image_atts = [a for a in attachments if a.get("is_image")]
    if image_atts:
        parts = [{
            "content_type": "image_asset_pointer",
            "asset_pointer": f"file-service://{a['file_id']}",
            "size_bytes": a.get("size") or 0,
            "width": a.get("width") or 0,
            "height": a.get("height") or 0,
        } for a in image_atts]
        parts.append(message)
        content = {"content_type": "multimodal_text", "parts": parts}
    else:
        content = {"content_type": "text", "parts": [message]}

    msg_metadata = {}
    if attachments:
        msg_metadata["attachments"] = [{
            "id": a["file_id"],
            "name": a.get("name"),
            "size": a.get("size") or 0,
            "mimeType": a.get("mime_type"),
            **({"width": a.get("width") or 0, "height": a.get("height") or 0}
               if a.get("is_image") else {}),
        } for a in attachments]

    body = {
        "action": "next",
        "messages": [{
            "id": str(uuid.uuid4()),
            "author": {"role": "user"},
            "content": content,
            "status": "finished_successfully",
            "recipient": "all",
            "metadata": msg_metadata,
        }],
        "model": model,
        "history_and_training_disabled": False,
        "force_use_sse": True,
        "supported_encodings": ["v1"],
        # Stream incrementally rather than buffering the whole reply server-side.
        "supports_buffering": False,
        "timezone_offset_min": -420,
        "system_hints": [],
        "client_prepare_state": "failure",
        "stream": True,
    }
    if conversation_id:
        body["conversation_id"] = conversation_id
    if parent:
        body["parent_message_id"] = parent

    extra = {
        "Accept": "text/event-stream,application/json",
        "Content-Type": "application/json",
        "Cache-Control": "no-cache",
        "x-oai-convo-session-id": str(uuid.uuid4()),
        "x-oai-turn-trace-id": str(uuid.uuid4()),
    }
    if sentinel_token:
        extra["x-sentinel-payload"] = json.dumps({"token": sentinel_token})

    req = urllib.request.Request(
        f"{BASE}/backend-api/f/conversation",
        data=json.dumps(body).encode(),
        method="POST",
        headers=headers("/backend-api/f/conversation", extra),
    )
    try:
        resp = urllib.request.urlopen(req, timeout=180)
    except urllib.error.HTTPError as e:
        detail = e.read()[:300].decode("utf-8", "ignore")
        fail(f"Send failed HTTP {e.code}: {detail}")
    except Exception as e:
        fail(f"Send failed: {e}")

    text, convid, cur_p, cur_o = "", conversation_id, "", ""
    emitted = ""  # clean text already streamed as deltas (length prefix)

    def extract(p, o, v):
        return v if (o == "append" and p == "/message/content/parts/0" and isinstance(v, str)) else None

    def flush_deltas():
        # Stream only the newly-clean text since the last flush.
        nonlocal emitted
        cur = _clean_safe(text)
        if len(cur) > len(emitted):
            emit({"type": "delta", "text": cur[len(emitted):]})
            emitted = cur

    for raw in resp:
        line = raw.decode("utf-8", "ignore").strip()
        if not line.startswith("data:"):
            continue
        d = line[5:].strip()
        if not d or d == "[DONE]":
            break
        try:
            ev = json.loads(d)
        except Exception:
            continue
        if isinstance(ev, dict) and ev.get("type"):
            if ev["type"] == "message_stream_complete":
                break
            if ev.get("conversation_id"):
                convid = ev["conversation_id"]
            continue
        if isinstance(ev, str):  # abbreviated event: bare value reuses last p/o
            t = extract(cur_p, cur_o, ev)
            if t:
                text += t
            if STREAM:
                flush_deltas()
            continue
        if ev.get("p") is not None:
            cur_p = ev["p"]
            cur_o = ev.get("o", cur_o)
        o = ev.get("o", cur_o)
        p = ev.get("p", cur_p)
        # The first token can arrive in a full message snapshot, before append
        # events. Ignoring it truncated new replies (e.g. "<box>" to "box>").
        value = ev.get("v")
        if p == "" and o in ("add", "replace") and isinstance(value, dict):
            snapshot = value.get("message")
            if (isinstance(snapshot, dict) and isinstance(snapshot.get("author"), dict)
                    and snapshot["author"].get("role") == "assistant"):
                content = snapshot.get("content")
                if (isinstance(content, dict) and content.get("content_type") in ("text", "multimodal_text")
                        and isinstance(content.get("parts"), list)):
                    text = "".join(part for part in content["parts"] if isinstance(part, str))
                    if STREAM:
                        flush_deltas()
        if o == "patch" and isinstance(ev.get("v"), list):
            for sub in ev["v"]:
                t = extract(sub.get("p", p), sub.get("o", o), sub.get("v"))
                if t:
                    text += t
            if STREAM:
                flush_deltas()
            continue
        if ev.get("conversation_id"):
            convid = ev["conversation_id"]
        t = extract(p, o, ev.get("v"))
        if t:
            text += t
        if STREAM:
            flush_deltas()

    final = _clean_full(text)
    if STREAM:
        emit({"type": "done", "reply": final, "conversation_id": convid})
    else:
        print(json.dumps({"reply": final, "conversation_id": convid}))


if __name__ == "__main__":
    main()
