#!/usr/bin/env python3
"""
Transcribe a local audio file using OpenAI Whisper.

Input  (stdin JSON): {"file_path","language","model"}
Output (stdout JSON): {"text": "..."} | {"error": "..."}
"""
import json
import os
import shutil
import sys


def fail(message):
    print(json.dumps({"error": message}))
    sys.exit(0)


def main():
    try:
        params = json.load(sys.stdin)
    except Exception as e:
        fail(f"Failed to read params from stdin: {e}")

    file_path = params.get("file_path") or ""
    if not file_path or not os.path.isfile(file_path):
        fail(f"File not found: {file_path}")
    if not shutil.which("ffmpeg"):
        fail("Local Whisper requires ffmpeg. Install it with: brew install ffmpeg")

    try:
        import whisper
    except Exception:
        fail("Local Whisper is not installed. Run: python3 -m pip install -U openai-whisper")

    # `small` is the one OpenAI Whisper checkpoint owned by Cortex local STT.
    # Live Voice, its installer and this compact-microphone fallback must not
    # silently create separate `base` + `small` cache entries.
    model_name = params.get("model") or "small"
    language = params.get("language") or None
    try:
        model = whisper.load_model(model_name)
        result = model.transcribe(file_path, language=language, fp16=False)
    except Exception as e:
        fail(f"Local Whisper transcription failed: {e}")

    text = (result or {}).get("text") or ""
    print(json.dumps({"text": text.strip()}))


if __name__ == "__main__":
    main()
