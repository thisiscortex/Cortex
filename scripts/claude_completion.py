#!/usr/bin/env python3
"""
Send a message to a Claude.ai conversation via the SSE completion endpoint.
All parameters (including cookies) are passed as a single JSON object via stdin.

Input  (stdin JSON):
  cookies      – dict of cookie name→value (from claude_cookies.py)
  orgId        – Claude.ai organisation UUID
  convId       – conversation UUID
  parentUuid   – UUID of the last message in the thread (parent of new turn)
  humanUuid    – new UUID to assign to the human turn
  asstUuid     – new UUID to assign to the assistant turn
  prompt       – the user's message text
  model        – model name (default: claude-fable-5)
  timezone     – IANA timezone string (default: UTC)
  stream       – when true, emit NDJSON token events instead of one blob

Output (stdout):
  stream=false → one JSON line: {"text": "..."} | {"error": "..."}
  stream=true  → NDJSON: {"type":"delta","text":"…"} repeated, then
                 {"type":"done","text":"<full>"} | {"type":"error","error":"…"}
"""
import sys, json

try:
    params = json.load(sys.stdin)
except Exception as e:
    print(json.dumps({"error": f"Failed to read params from stdin: {e}"}))
    sys.exit(1)

cookies    = params.get("cookies", {})
org_id     = params.get("orgId", "")
conv_id    = params.get("convId", "")
parent_uuid = params.get("parentUuid", "")
human_uuid  = params.get("humanUuid", "")
asst_uuid   = params.get("asstUuid", "")
prompt      = params.get("prompt", "")
model       = params.get("model", "claude-fable-5")
timezone    = params.get("timezone", "UTC")
# Claude.ai file UUIDs (from claude_upload.py) to attach as images.
files       = params.get("files") or []
stream      = bool(params.get("stream"))


def emit(obj):
    print(json.dumps(obj), flush=True)


def fail(msg):
    # In stream mode the route forwards events verbatim, so type the error.
    emit({"type": "error", "error": msg} if stream else {"error": msg})
    sys.exit(0 if stream else 1)


device_id = cookies.get("anthropic-device-id", "")

headers = {
    "accept": "text/event-stream",
    "accept-language": "en-US,en;q=0.9",
    "anthropic-client-platform": "web_claude_ai",
    "content-type": "application/json",
    "origin": "https://claude.ai",
    "referer": f"https://claude.ai/chat/{conv_id}",
    "sec-ch-ua": '"Google Chrome";v="120", "Chromium";v="120", "Not)A;Brand";v="24"',
    "sec-ch-ua-mobile": "?0",
    "sec-ch-ua-platform": '"macOS"',
    "sec-fetch-dest": "empty",
    "sec-fetch-mode": "cors",
    "sec-fetch-site": "same-origin",
    "user-agent": (
        "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) "
        "AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36"
    ),
}
if device_id:
    headers["anthropic-device-id"] = device_id

body = {
    "prompt": prompt,
    "parent_message_uuid": parent_uuid,
    "timezone": timezone,
    "locale": "en-US",
    "model": model,
    "effort": "high",
    "thinking_mode": "auto",
    "tools": [],
    "turn_message_uuids": {
        "human_message_uuid": human_uuid,
        "assistant_message_uuid": asst_uuid,
    },
    "attachments": [],
    "files": files,
    "sync_sources": [],
    "rendering_mode": "messages",
}

url = f"https://claude.ai/api/organizations/{org_id}/chat_conversations/{conv_id}/completion"


def sse_text_delta(data_str):
    """Pull the assistant answer text out of one SSE `data:` payload, or None.
    Handles the messages-format content_block_delta and the legacy completion
    event; thinking deltas are intentionally skipped (rendered separately)."""
    if not data_str or data_str == "[DONE]":
        return None
    try:
        event = json.loads(data_str)
    except json.JSONDecodeError:
        return None
    t = event.get("type", "")
    if t == "content_block_delta":
        delta = event.get("delta", {})
        if delta.get("type") == "text_delta":
            return delta.get("text", "")
    elif t == "completion":
        return event.get("completion", "")
    return None


def run_stream():
    """Stream the turn token-by-token via curl_cffi (tls_client buffers the whole
    body, so it can't drive a live typewriter)."""
    try:
        from curl_cffi import requests as cffi_requests
    except ImportError:
        fail("curl_cffi not installed. Run: pip3 install curl_cffi --break-system-packages")

    try:
        resp = cffi_requests.post(
            url, headers=headers, cookies=cookies, json=body,
            impersonate="chrome120", stream=True, timeout=600,
        )
    except Exception as e:
        fail(f"Completion request failed: {e}")

    if resp.status_code != 200:
        # With stream=True the body must be drained explicitly to see the error.
        detail = ""
        try:
            for chunk in resp.iter_content():
                detail += chunk.decode("utf-8", "ignore") if isinstance(chunk, (bytes, bytearray)) else str(chunk)
                if len(detail) > 400:
                    break
        except Exception:
            pass
        fail(f"HTTP {resp.status_code}: {detail[:400]}")

    full = []
    try:
        for raw in resp.iter_lines():
            if not raw:
                continue
            line = raw.decode("utf-8", "ignore") if isinstance(raw, (bytes, bytearray)) else raw
            line = line.strip()
            if not line.startswith("data:"):
                continue
            piece = sse_text_delta(line[5:].strip())
            if piece:
                full.append(piece)
                emit({"type": "delta", "text": piece})
    except Exception as e:
        # Surface a mid-stream failure but keep whatever already arrived.
        emit({"type": "error", "error": str(e)})
        return
    finally:
        try:
            resp.close()
        except Exception:
            pass

    emit({"type": "done", "text": "".join(full)})


def run_buffered():
    """Original buffered path: post, read the whole SSE body, return one blob."""
    try:
        import tls_client
    except ImportError:
        print(json.dumps({
            "error": "tls-client not installed. Run: pip3 install tls-client --break-system-packages"
        }))
        sys.exit(1)

    session = tls_client.Session(client_identifier="chrome_120", random_tls_extension_order=True)
    try:
        resp = session.post(url, headers=headers, cookies=cookies, json=body)
        if resp.status_code != 200:
            print(json.dumps({"error": f"HTTP {resp.status_code}: {resp.text[:400]}"}))
            sys.exit(1)

        text_parts = []
        for line in resp.text.split("\n"):
            line = line.strip()
            if not line.startswith("data:"):
                continue
            piece = sse_text_delta(line[5:].strip())
            if piece:
                text_parts.append(piece)

        print(json.dumps({"text": "".join(text_parts)}))
    except Exception as e:
        print(json.dumps({"error": str(e)}))


if stream:
    run_stream()
else:
    run_buffered()
