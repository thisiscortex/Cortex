#!/usr/bin/env python3
"""
Fetch a ChatGPT *library* file (image or document) and return it base64-encoded
so the Node server can proxy it into the side-chat search results.

Unlike codex_file.py — which goes through the Android host and, for library
files, stalls for minutes before failing — this stays on chatgpt.com with Chrome
TLS impersonation (same path as codex_api.py), which resolves in ~1s.

Two modes (stdin JSON):
  {"file_id": "file_..."}   two hops: /backend-api/files/{id}/download gives a
                            short-lived estuary download_url, then fetch it.
  {"url": "https://chatgpt.com/backend-api/estuary/content?..."}
                            one hop: fetch a pre-signed estuary URL directly
                            (e.g. the 256px thumbnail_url from global/search).

The estuary bytes are gated by the Bearer token, so the browser can't load them
directly; this script attaches the token the server passes on stdin.

Output (stdout JSON): {"contentType": "...", "fileName": "...", "dataB64": "..."}
                    | {"error": "..."}
"""
import sys, json, base64, socket, urllib.request, urllib.error

# Force IPv4. On this network the IPv6 route to Cloudflare stalls in SYN_SENT for
# ~30s before falling back, which would make every thumbnail fetch feel hung.
_orig_getaddrinfo = socket.getaddrinfo
def _ipv4_only(host, *args, **kwargs):
    return [info for info in _orig_getaddrinfo(host, *args, **kwargs) if info[0] == socket.AF_INET]
socket.getaddrinfo = _ipv4_only

ESTUARY_PREFIX = "https://chatgpt.com/backend-api/estuary/content"
USER_AGENT = ("Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 "
             "(KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36")


def fail(msg):
    print(json.dumps({"error": msg}))
    sys.exit(0)


def main():
    try:
        payload = json.load(sys.stdin)
    except Exception as e:
        fail(f"Failed to read params from stdin: {e}")

    token = (payload or {}).get("token")
    account_id = (payload or {}).get("accountId") or ""
    file_id = ((payload or {}).get("file_id") or "").strip()
    direct_url = ((payload or {}).get("url") or "").strip()
    if not token:
        fail("No Codex access token provided. Is Codex logged in (~/.codex/auth.json)?")
    if not file_id and not direct_url:
        fail("Either file_id or url is required")
    # A direct URL is fetched verbatim, so it must be a chatgpt.com estuary path
    # — never an arbitrary host (SSRF guard).
    if direct_url and not direct_url.startswith(ESTUARY_PREFIX):
        fail("url must be a chatgpt.com estuary content URL")

    file_name = ""
    fallback_ct = "application/octet-stream"
    url = direct_url

    # The /backend-api/files/{id}/download metadata sits behind Cloudflare, so it
    # needs Chrome TLS impersonation (tls-client). The estuary bytes themselves
    # are then fetched with urllib, which — unlike tls-client — is binary-safe
    # (tls-client decodes the body as text and mangles non-UTF-8 bytes).
    if not url:
        try:
            import tls_client
        except ImportError:
            fail(f"tls-client not installed. Run: {sys.executable} -m pip install tls-client --break-system-packages")
        session = tls_client.Session(client_identifier="chrome_120", random_tls_extension_order=True)
        meta_headers = {
            "accept": "*/*",
            "authorization": f"Bearer {token}",
            "user-agent": USER_AGENT,
            "referer": "https://chatgpt.com/",
        }
        if account_id:
            meta_headers["chatgpt-account-id"] = account_id
        meta_resp = session.get(f"https://chatgpt.com/backend-api/files/{file_id}/download", headers=meta_headers)
        if meta_resp.status_code not in (200, 201):
            fail(f"HTTP {meta_resp.status_code} resolving download url for {file_id}")
        try:
            meta = json.loads(meta_resp.text)
        except Exception:
            fail(f"Bad download metadata for {file_id}: {meta_resp.text[:200]}")
        url = meta.get("download_url")
        if not url:
            fail(f"No download_url for {file_id}: {json.dumps(meta)[:200]}")
        file_name = meta.get("file_name") or ""
        fallback_ct = meta.get("mime_type") or fallback_ct

    content_headers = {
        "User-Agent": USER_AGENT,
        "Authorization": f"Bearer {token}",
        "Accept": "image/*,*/*;q=0.8",
    }
    if account_id:
        content_headers["chatgpt-account-id"] = account_id
    req = urllib.request.Request(url, headers=content_headers)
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
        "fileName": file_name,
        "dataB64": base64.b64encode(content).decode("ascii"),
    }))


if __name__ == "__main__":
    main()
