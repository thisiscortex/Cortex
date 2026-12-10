#!/usr/bin/env python3
"""
Make a claude.ai API request using Chrome TLS impersonation to bypass Cloudflare.
Reads cookies (and, for writes, a request body) as JSON from stdin — pre-computed
by the server, so no Keychain prompt here.

Usage: echo '<json>' | python3 claude_api.py <api-path> [method]

stdin is either the raw cookies dict (legacy GET callers) or, for writes,
{"cookies": {...}, "body": {...}}. method defaults to GET.
"""
import sys, json

if len(sys.argv) < 2:
    print(json.dumps({"error": "Usage: claude_api.py <api-path> [method]"}))
    sys.exit(1)

api_path = sys.argv[1]
method = (sys.argv[2] if len(sys.argv) > 2 else "GET").upper()

# Cookies (and optional body) are passed via stdin — no Keychain access here.
try:
    payload = json.load(sys.stdin)
except Exception as e:
    print(json.dumps({"error": "Failed to read payload from stdin: " + str(e)}))
    sys.exit(1)

if isinstance(payload, dict) and "cookies" in payload:
    cookies = payload["cookies"]
    body = payload.get("body")
else:
    cookies = payload  # legacy: stdin is the cookies dict itself
    body = None

# Make the request using Chrome TLS impersonation
try:
    import tls_client
except ImportError:
    print(json.dumps({"error": f"tls-client not installed. Run: {sys.executable} -m pip install tls-client --break-system-packages"}))
    sys.exit(1)

session = tls_client.Session(
    client_identifier="chrome_120",
    random_tls_extension_order=True
)

headers = {
    "accept": "*/*",
    "accept-language": "en-US,en;q=0.9",
    "content-type": "application/json",
    "sec-ch-ua": '"Google Chrome";v="120", "Chromium";v="120", "Not)A;Brand";v="24"',
    "sec-ch-ua-mobile": "?0",
    "sec-ch-ua-platform": '"macOS"',
    "sec-fetch-dest": "empty",
    "sec-fetch-mode": "cors",
    "sec-fetch-site": "same-origin",
    "user-agent": "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36",
    "referer": "https://claude.ai/",
}

try:
    url = f"https://claude.ai{api_path}"
    if method == "POST":
        resp = session.post(url, headers=headers, cookies=cookies, json=body)
    else:
        resp = session.get(url, headers=headers, cookies=cookies)

    if resp.status_code in (200, 201):
        # Some write endpoints return an empty body on success.
        print(resp.text or json.dumps({"ok": True}))
    else:
        print(json.dumps({"error": f"HTTP {resp.status_code}: {resp.text[:400]}"}))
except Exception as e:
    print(json.dumps({"error": str(e)}))
