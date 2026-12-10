#!/usr/bin/env python3
"""
End-to-end harness for the ChatGPT attachment path. Drives codex_upload.py then
codex_send.py over real stdin JSON — the exact contract lib/codex-web.ts uses —
against the live ChatGPT backend with the local ~/.codex/auth.json.

Generates a solid-colored PNG (no Pillow needed) and asks the model to name the
dominant color, so a correct answer proves the image bytes actually reached the
vision model, not just that the HTTP calls returned 200.

Usage:  python3 scripts/test_codex_attachment.py
"""
import os, sys, json, zlib, struct, subprocess, tempfile

HERE = os.path.dirname(os.path.abspath(__file__))
COLOR_NAME = "red"
COLOR_RGB = (220, 30, 30)


def make_png(width, height, rgb):
    """Minimal solid-color truecolor PNG using only the stdlib."""
    row = b"\x00" + (bytes(rgb) * width)
    raw = row * height

    def chunk(typ, data):
        return (
            struct.pack(">I", len(data))
            + typ + data
            + struct.pack(">I", zlib.crc32(typ + data) & 0xFFFFFFFF)
        )

    ihdr = struct.pack(">IIBBBBB", width, height, 8, 2, 0, 0, 0)  # 8-bit RGB
    return (
        b"\x89PNG\r\n\x1a\n"
        + chunk(b"IHDR", ihdr)
        + chunk(b"IDAT", zlib.compress(raw))
        + chunk(b"IEND", b"")
    )


def run_script(name, payload):
    proc = subprocess.run(
        [sys.executable, os.path.join(HERE, name)],
        input=json.dumps(payload).encode(),
        capture_output=True,
        timeout=240,
    )
    out = proc.stdout.decode("utf-8", "ignore").strip()
    err = proc.stderr.decode("utf-8", "ignore").strip()
    try:
        data = json.loads(out)
    except Exception:
        print(f"  ✗ {name}: non-JSON output: {out[:300]} | stderr: {err[:300]}")
        sys.exit(1)
    if isinstance(data, dict) and data.get("error"):
        print(f"  ✗ {name}: {data['error']}")
        sys.exit(1)
    return data


def main():
    auth = os.path.expanduser("~/.codex/auth.json")
    if not os.path.isfile(auth):
        print(f"✗ No auth at {auth}. Run `codex` to log in first.")
        sys.exit(1)

    with tempfile.NamedTemporaryFile(suffix=".png", delete=False) as f:
        png_path = f.name
        f.write(make_png(96, 96, COLOR_RGB))

    try:
        print(f"1) Uploading {COLOR_NAME} test PNG ({os.path.getsize(png_path)} bytes)…")
        up = run_script("codex_upload.py", {
            "file_path": png_path,
            "file_name": "swatch.png",
            "content_type": "image/png",
        })
        print(f"   ✓ file_id={up.get('file_id')} dims={up.get('width')}x{up.get('height')} is_image={up.get('is_image')}")
        assert up.get("file_id"), "no file_id returned"
        assert up.get("width") == 96 and up.get("height") == 96, "wrong dimensions sniffed"
        assert up.get("is_image") is True, "image not flagged"

        # Shape the attachment exactly as lib/codex-web.ts codexSend serializes it.
        attachment = {
            "file_id": up["file_id"],
            "name": up.get("name"),
            "mime_type": up.get("mime_type"),
            "size": up.get("size"),
            "is_image": up.get("is_image"),
            "width": up.get("width"),
            "height": up.get("height"),
        }

        print("2) Sending a new conversation with the image attached…")
        send = run_script("codex_send.py", {
            "conversation_id": None,
            "message": "What is the single dominant color of the attached image? Reply with just one word.",
            "attachments": [attachment],
        })
        reply = (send.get("reply") or "").strip()
        convid = send.get("conversation_id")
        print(f"   ✓ conversation_id={convid}")
        print(f"   ↳ reply: {reply!r}")
        assert convid, "no conversation_id returned"
        assert reply, "empty reply"

        if COLOR_NAME in reply.lower():
            print(f"\n✅ PASS — model saw the image and answered '{COLOR_NAME}'. Vision attachment works e2e.")
        else:
            print(f"\n⚠️  Reply did not mention '{COLOR_NAME}'. HTTP path worked, but verify the model received the image.")
            sys.exit(2)
    finally:
        try:
            os.unlink(png_path)
        except OSError:
            pass


if __name__ == "__main__":
    main()
