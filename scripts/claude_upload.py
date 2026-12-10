#!/usr/bin/env python3
"""
Upload a file to Claude.ai's file API so it can be attached to a conversation.
All parameters (including cookies) are passed as a single JSON object via stdin.

Input (stdin JSON):
  cookies      – dict of cookie name→value (from claude_cookies.py)
  orgId        – Claude.ai organisation UUID
  filePath     – absolute path to the local file to upload
  fileName     – original file name to present to Claude.ai
  contentType  – MIME type (default: application/octet-stream)

Output (stdout JSON):
  the raw file object returned by Claude.ai (contains file_uuid / uuid) on success
  {"error": "..."} on failure

Claude.ai exposes no documented upload endpoint, so we post a manually-built
multipart body (tls_client has no native files= support) and let the caller pull
the uuid out of whichever field is present.
"""
import sys, json, os, uuid as uuidlib

try:
    params = json.load(sys.stdin)
except Exception as e:
    print(json.dumps({"error": f"Failed to read params from stdin: {e}"}))
    sys.exit(1)

cookies      = params.get("cookies", {})
org_id       = params.get("orgId", "")
file_path    = params.get("filePath", "")
file_name    = params.get("fileName") or os.path.basename(file_path)
content_type = params.get("contentType") or "application/octet-stream"

if not org_id or not file_path:
    print(json.dumps({"error": "orgId and filePath are required"}))
    sys.exit(1)
if not os.path.isfile(file_path):
    print(json.dumps({"error": f"File not found: {file_path}"}))
    sys.exit(1)

try:
    import tls_client
except ImportError:
    print(json.dumps({
        "error": "tls-client not installed. Run: pip3 install tls-client --break-system-packages"
    }))
    sys.exit(1)

session = tls_client.Session(client_identifier="chrome_120", random_tls_extension_order=True)

with open(file_path, "rb") as f:
    file_bytes = f.read()

# Build a multipart/form-data body by hand. The web client sends the binary under
# the field name "file".
boundary = "----WebKitFormBoundary" + uuidlib.uuid4().hex
# Quote-escape the filename defensively (safe_name on the server already strips
# most of this, but uploads can originate elsewhere).
safe_filename = file_name.replace('"', "")
preamble = (
    f"--{boundary}\r\n"
    f'Content-Disposition: form-data; name="file"; filename="{safe_filename}"\r\n'
    f"Content-Type: {content_type}\r\n\r\n"
).encode("utf-8")
epilogue = f"\r\n--{boundary}--\r\n".encode("utf-8")
body = preamble + file_bytes + epilogue

headers = {
    "accept": "*/*",
    "accept-language": "en-US,en;q=0.9",
    "anthropic-client-platform": "web_claude_ai",
    "content-type": f"multipart/form-data; boundary={boundary}",
    "origin": "https://claude.ai",
    "referer": "https://claude.ai/",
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
device_id = cookies.get("anthropic-device-id", "")
if device_id:
    headers["anthropic-device-id"] = device_id

# Endpoint candidates — the upload URL has changed across claude.ai versions, so
# try the known forms in order and use the first that accepts the file.
candidates = [
    f"/api/{org_id}/upload",
    f"/api/organizations/{org_id}/upload",
]

last_err = None
try:
    for api_path in candidates:
        url = f"https://claude.ai{api_path}"
        resp = session.post(url, headers=headers, cookies=cookies, data=body)
        if resp.status_code in (200, 201):
            try:
                print(json.dumps(json.loads(resp.text)))
            except json.JSONDecodeError:
                print(json.dumps({"error": f"Non-JSON upload response: {resp.text[:400]}"}))
            sys.exit(0)
        # 404/405 → wrong path, try the next candidate; otherwise remember why.
        last_err = f"HTTP {resp.status_code} at {api_path}: {resp.text[:300]}"
        if resp.status_code not in (404, 405):
            break
    print(json.dumps({"error": last_err or "Upload failed"}))
except Exception as e:
    print(json.dumps({"error": str(e)}))
