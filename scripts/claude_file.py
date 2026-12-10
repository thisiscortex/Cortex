#!/usr/bin/env python3
"""
Fetch a binary asset (image thumbnail/preview) from claude.ai and return it
base64-encoded so the Node server can proxy it to the browser. claude.ai file
URLs sit behind Cloudflare and require the auth cookies + Chrome TLS
impersonation, so the browser can't load them directly.

Uses curl_cffi (not tls_client) because tls_client decodes every response body
as UTF-8 text, which corrupts binary downloads — non-ASCII bytes come back as
the U+FFFD replacement char and the image no longer decodes. curl_cffi
impersonates Chrome *and* preserves raw bytes.

Input (stdin JSON):
  cookies – dict of cookie name→value (from claude_cookies.py)
  path    – claude.ai API path, e.g. /api/{org}/files/{uuid}/thumbnail

Output (stdout JSON):
  {"contentType": "image/webp", "dataB64": "..."} on success
  {"error": "..."} on failure
"""
import sys, json, base64

try:
    params = json.load(sys.stdin)
except Exception as e:
    print(json.dumps({"error": f"Failed to read params from stdin: {e}"}))
    sys.exit(1)

cookies = params.get("cookies", {})
path = params.get("path", "")
if not path:
    print(json.dumps({"error": "path is required"}))
    sys.exit(1)

try:
    from curl_cffi import requests as cffi_requests
except ImportError:
    print(json.dumps({
        "error": "curl_cffi not installed. Run: pip3 install curl_cffi --break-system-packages"
    }))
    sys.exit(1)

headers = {
    "accept": "image/webp,image/*,*/*;q=0.8",
    "accept-language": "en-US,en;q=0.9",
    "referer": "https://claude.ai/",
    "sec-fetch-dest": "image",
    "sec-fetch-mode": "no-cors",
    "sec-fetch-site": "same-origin",
}

try:
    resp = cffi_requests.get(
        f"https://claude.ai{path}",
        headers=headers,
        cookies=cookies,
        impersonate="chrome120",
        timeout=30,
    )
    if resp.status_code != 200:
        text = resp.text if isinstance(resp.text, str) else ""
        print(json.dumps({"error": f"HTTP {resp.status_code}: {text[:200]}"}))
        sys.exit(1)
    content = resp.content  # raw bytes, uncorrupted
    content_type = resp.headers.get("content-type") or "application/octet-stream"
    print(json.dumps({
        "contentType": content_type,
        "dataB64": base64.b64encode(content).decode("ascii"),
    }))
except Exception as e:
    print(json.dumps({"error": str(e)}))
