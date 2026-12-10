#!/usr/bin/env python3
"""
Make a chatgpt.com backend-api request using Chrome TLS impersonation to clear
Cloudflare. Mirrors claude_api.py, but authenticates with the OAuth Bearer token
that the Codex CLI stores (plaintext) in ~/.codex/auth.json — so there's no
Keychain prompt and no cookies to decrypt.

The token (and account id) are passed in via stdin by the server, already read
from auth.json, so this script never touches the filesystem.

Usage: echo '<json>' | python3 codex_api.py <api-path> [method]

stdin JSON: {"token": "...", "accountId": "...", "body": {...}, "headers": {...}, "rawErrors": true}
  body is optional and only used for POST. method defaults to GET.
  headers is optional: only the ALLOWED_EXTRA_HEADERS below are forwarded (the
  ChatGPT locked-chats project id and PIN header), never argv or logs.
  rawErrors is optional: every non-2xx is reported as {"error", "status", "code"}
  so a caller can tell an incorrect PIN (401) from a rejected login.
"""
import sys, json

if len(sys.argv) < 2:
    print(json.dumps({"error": "Usage: codex_api.py <api-path> [method]"}))
    sys.exit(1)

api_path = sys.argv[1]
method = (sys.argv[2] if len(sys.argv) > 2 else "GET").upper()

try:
    payload = json.load(sys.stdin)
except Exception as e:
    print(json.dumps({"error": "Failed to read payload from stdin: " + str(e)}))
    sys.exit(1)

token = (payload or {}).get("token")
account_id = (payload or {}).get("accountId")
body = (payload or {}).get("body")
extra_headers = (payload or {}).get("headers")
raw_errors = bool((payload or {}).get("rawErrors"))

if not token:
    print(json.dumps({"error": "No Codex access token provided. Is Codex logged in (~/.codex/auth.json)?"}))
    sys.exit(1)

try:
    import tls_client
except ImportError:
    print(json.dumps({"error": f"tls-client not installed. Run: {sys.executable} -m pip install tls-client --break-system-packages"}))
    sys.exit(1)

session = tls_client.Session(
    client_identifier="chrome_120",
    random_tls_extension_order=True,
)

headers = {
    "accept": "*/*",
    "accept-language": "en-US,en;q=0.9",
    "authorization": f"Bearer {token}",
    "content-type": "application/json",
    "oai-language": "en-US",
    "sec-ch-ua": '"Google Chrome";v="120", "Chromium";v="120", "Not)A;Brand";v="24"',
    "sec-ch-ua-mobile": "?0",
    "sec-ch-ua-platform": '"macOS"',
    "sec-fetch-dest": "empty",
    "sec-fetch-mode": "cors",
    "sec-fetch-site": "same-origin",
    "user-agent": "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36",
    "referer": "https://chatgpt.com/",
}
if account_id:
    headers["chatgpt-account-id"] = account_id

# ChatGPT's locked chats are enforced per request: the app sends the locked
# project id and the account PIN as headers on every call that touches them.
ALLOWED_EXTRA_HEADERS = {"chatgpt-project-id", "x-openai-locked-chats-pin"}
if isinstance(extra_headers, dict):
    for name, value in extra_headers.items():
        if isinstance(name, str) and name.lower() in ALLOWED_EXTRA_HEADERS and isinstance(value, str) and value:
            headers[name.lower()] = value

try:
    url = f"https://chatgpt.com{api_path}"
    if method == "POST":
        resp = session.post(url, headers=headers, json=body)
    else:
        resp = session.get(url, headers=headers)

    if resp.status_code in (200, 201):
        print(resp.text or json.dumps({"ok": True}))
    elif raw_errors:
        code = None
        try:
            detail = resp.json().get("detail")
            if isinstance(detail, dict):
                code = detail.get("code")
        except Exception:
            pass
        print(json.dumps({
            "error": f"HTTP {resp.status_code}: {resp.text[:400]}",
            "status": resp.status_code,
            "code": code,
        }))
    elif resp.status_code in (401, 403):
        # 401 = expired/invalid token; 403 = Cloudflare/permission. Surface a
        # clear, actionable message rather than the raw HTML challenge page.
        print(json.dumps({
            "error": f"HTTP {resp.status_code}: Codex token rejected or blocked. "
                     "Run `codex` once to refresh the login, then retry."
        }))
    else:
        print(json.dumps({"error": f"HTTP {resp.status_code}: {resp.text[:400]}"}))
except Exception as e:
    print(json.dumps({"error": str(e)}))
