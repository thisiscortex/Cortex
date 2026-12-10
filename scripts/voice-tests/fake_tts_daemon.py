#!/usr/bin/env python3
"""Protocol-compatible stand-in for scripts/tts_pocket.py --daemon (tests only).

Same wire format as the real daemon: newline-JSON requests on stdin, framed
24 kHz s16le PCM on stdout ([uint32 BE len][PCM]... then [uint32 BE 0]), and
the line READY on stderr. It records its pid in $FAKE_TTS_PIDDIR so a verifier
can count live daemons, and exits when stdin closes - exactly like the real
daemon, which is what makes a killed owner leave no orphan.
"""
import json
import os
import struct
import sys
import time


def main() -> None:
    pid_dir = os.environ.get("FAKE_TTS_PIDDIR")
    if pid_dir:
        os.makedirs(pid_dir, exist_ok=True)
        with open(os.path.join(pid_dir, f"{os.getpid()}.pid"), "w") as handle:
            handle.write(str(os.getpid()))
    time.sleep(float(os.environ.get("FAKE_TTS_STARTUP_SECONDS", "0.2")))
    sys.stderr.write("READY\n")
    sys.stderr.flush()
    out = sys.stdout.buffer
    for line in sys.stdin:
        line = line.strip()
        if not line:
            continue
        request = json.loads(line)
        if request.get("op") == "close":
            break
        pcm = b"\x01\x00" * 2400
        out.write(struct.pack(">I", len(pcm)))
        out.write(pcm)
        out.write(struct.pack(">I", 0))
        out.flush()


if __name__ == "__main__":
    main()
