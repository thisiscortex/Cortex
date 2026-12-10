"""Self-hosted Whisper STT service.

Loads an openai-whisper model once into memory and exposes a single
POST /transcribe endpoint. The Node server forwards recorded audio here so
transcription runs fully locally — no external API, no per-minute cost.

Run:  python3 stt_server.py
Env:  WHISPER_MODEL (default "base"), STT_PORT (default 8788)
"""

import json
import os
import tempfile
import warnings
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import urlparse, parse_qs

import whisper

warnings.filterwarnings("ignore")

MODEL_NAME = os.environ.get("WHISPER_MODEL", "small")  # 'small' handles Vietnamese well; 'base' is too weak
PORT = int(os.environ.get("STT_PORT", "8788"))

print(f"[stt] loading whisper model '{MODEL_NAME}' ...", flush=True)
MODEL = whisper.load_model(MODEL_NAME)
print(f"[stt] model ready", flush=True)


def normalize_lang(raw):
    """Map a BCP-47 code (or 'auto'/empty) to a Whisper 2-letter code or None."""
    if not raw or raw == "auto":
        return None
    return raw.split("-")[0].lower()  # "vi-VN" -> "vi", "zh-CN" -> "zh"


class Handler(BaseHTTPRequestHandler):
    def log_message(self, *args):
        pass  # quiet default logging

    def do_POST(self):
        if urlparse(self.path).path != "/transcribe":
            self.send_error(404)
            return

        length = int(self.headers.get("Content-Length", 0))
        if length <= 0:
            self._json(400, {"error": "empty body"})
            return

        audio = self.rfile.read(length)
        qs = parse_qs(urlparse(self.path).query)
        lang = normalize_lang(qs.get("lang", [None])[0])

        # Whisper reads the file via ffmpeg, so the container (webm/opus) is fine.
        tmp = tempfile.NamedTemporaryFile(suffix=".webm", delete=False)
        try:
            tmp.write(audio)
            tmp.close()
            result = MODEL.transcribe(tmp.name, language=lang, fp16=False)
            text = (result.get("text") or "").strip()
            detected = result.get("language")
            self._json(200, {"text": text, "detectedLang": detected})
        except Exception as e:  # noqa: BLE001 - surface any transcription failure
            print(f"[stt] error: {e}", flush=True)
            self._json(500, {"error": str(e)})
        finally:
            try:
                os.unlink(tmp.name)
            except OSError:
                pass

    def _json(self, code, payload):
        body = json.dumps(payload).encode("utf-8")
        self.send_response(code)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)


if __name__ == "__main__":
    server = ThreadingHTTPServer(("127.0.0.1", PORT), Handler)
    print(f"[stt] listening on http://127.0.0.1:{PORT}", flush=True)
    server.serve_forever()
