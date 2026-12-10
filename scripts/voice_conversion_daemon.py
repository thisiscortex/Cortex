#!/usr/bin/env python3
"""Private version-1 VC protocol daemon.

The --fake backend is deliberately the only backend implemented here. It is a
protocol/streaming test double, not a voice converter and must never be used to
claim model quality. A real adapter is admitted only after stage-01 provenance,
asset, license, and benchmark records exist.
"""
from __future__ import annotations

import argparse
import json
import struct
import sys
from dataclasses import dataclass

MAX_HEADER_BYTES = 16_384
MAX_PAYLOAD_BYTES = 393_216
MAX_AUDIO_MS_PER_CONVERT = 2_000
MAX_ID_BYTES = 128
MAX_STREAM_ID_BYTES = 128
MAX_CODE_BYTES = 64
MAX_REASON_BYTES = 512
MAX_ACTIVE_STREAMS = 8

OPS = {"health", "convert", "flush", "reset", "release", "shutdown"}


def _bounded(value: object, maximum: int) -> bool:
    return isinstance(value, str) and 0 < len(value.encode("utf-8")) <= maximum


def _write_frame(header: dict[str, object], payload: bytes = b"") -> None:
    header = {**header, "version": 1, "payloadBytes": len(payload)}
    encoded = json.dumps(header, separators=(",", ":"), ensure_ascii=False).encode("utf-8")
    if len(encoded) > MAX_HEADER_BYTES:
        return
    sys.stdout.buffer.write(struct.pack(">I", len(encoded)))
    sys.stdout.buffer.write(encoded)
    sys.stdout.buffer.write(payload)
    sys.stdout.buffer.flush()


def _error(request_id: str, code: str, reason: str) -> None:
    _write_frame({"id": request_id, "op": "error", "code": code, "reason": reason[:MAX_REASON_BYTES]})


@dataclass
class Stream:
    generation: int = 0
    next_sequence: int = 0
    payload_bytes: int = 0


def _read_frame() -> tuple[dict[str, object], bytes] | None:
    prefix = sys.stdin.buffer.read(4)
    if not prefix:
        return None
    if len(prefix) != 4:
        raise ValueError("malformed-length")
    header_bytes = struct.unpack(">I", prefix)[0]
    if header_bytes == 0 or header_bytes > MAX_HEADER_BYTES:
        raise ValueError("header-too-large")
    raw_header = sys.stdin.buffer.read(header_bytes)
    if len(raw_header) != header_bytes:
        raise ValueError("truncated-header")
    try:
        header = json.loads(raw_header.decode("utf-8"))
    except (UnicodeDecodeError, json.JSONDecodeError) as exc:
        raise ValueError("invalid-header") from exc
    if not isinstance(header, dict):
        raise ValueError("invalid-header")
    payload_bytes = header.get("payloadBytes")
    if not isinstance(payload_bytes, int) or payload_bytes < 0 or payload_bytes > MAX_PAYLOAD_BYTES:
        raise ValueError("payload-too-large")
    payload = sys.stdin.buffer.read(payload_bytes)
    if len(payload) != payload_bytes:
        raise ValueError("truncated-payload")
    return header, payload


def _validate_common(header: dict[str, object]) -> tuple[str, str] | None:
    request_id = header.get("id")
    op = header.get("op")
    if not _bounded(request_id, MAX_ID_BYTES):
        return "", "invalid-id"
    if header.get("version") != 1 or not isinstance(op, str) or op not in OPS:
        return request_id, "invalid-operation"
    return request_id, ""


def run(fake: bool) -> int:
    if not fake:
        print("voice_conversion_daemon: no reviewed backend is installed", file=sys.stderr)
        return 2
    streams: dict[str, Stream] = {}
    _write_frame({"id": "ready", "op": "ready", "backend": "fake-pass-through", "state": "ready"})
    while True:
        try:
            frame = _read_frame()
        except ValueError as exc:
            _error("", str(exc), "request rejected")
            continue
        if frame is None:
            return 0
        header, payload = frame
        validated = _validate_common(header)
        if validated is None:
            _error("", "invalid-request", "request rejected")
            continue
        request_id, error = validated
        if error:
            _error(request_id, error, "request rejected")
            continue
        op = header["op"]
        if op == "health":
            _write_frame({"id": request_id, "op": "result", "backend": "fake-pass-through", "state": "ready"})
            continue
        if op == "shutdown":
            _write_frame({"id": request_id, "op": "result", "backend": "fake-pass-through"})
            return 0

        stream_id = header.get("streamId")
        if not _bounded(stream_id, MAX_STREAM_ID_BYTES):
            _error(request_id, "invalid-stream-id", "request rejected")
            continue
        stream = streams.get(stream_id)
        if op == "convert":
            generation = header.get("generation")
            sequence = header.get("sequence")
            sample_rate = header.get("sampleRate")
            if not isinstance(generation, int) or generation < 0 or not isinstance(sequence, int) or sequence < 0:
                _error(request_id, "invalid-order", "request rejected")
                continue
            if not isinstance(sample_rate, int) or sample_rate <= 0 or header.get("channels", 1) != 1:
                _error(request_id, "invalid-audio", "request rejected")
                continue
            if len(payload) % 2 or len(payload) > MAX_PAYLOAD_BYTES or len(payload) * 1000 > sample_rate * MAX_AUDIO_MS_PER_CONVERT * 2:
                _error(request_id, "audio-limit", "request rejected")
                continue
            if stream is None:
                if len(streams) >= MAX_ACTIVE_STREAMS:
                    _error(request_id, "stream-limit", "request rejected")
                    continue
                stream = Stream(generation=generation)
                streams[stream_id] = stream
            if generation != stream.generation or sequence != stream.next_sequence:
                _error(request_id, "stale-or-skipped-sequence", "request rejected")
                continue
            stream.next_sequence += 1
            stream.payload_bytes += len(payload)
            _write_frame({"id": request_id, "op": "result", "streamId": stream_id, "generation": generation, "sequence": sequence, "outputSamples": len(payload) // 2, "backend": "fake-pass-through"}, payload)
        elif op == "flush":
            if stream is None:
                _error(request_id, "unknown-stream", "request rejected")
                continue
            _write_frame({"id": request_id, "op": "result", "streamId": stream_id, "generation": stream.generation, "backend": "fake-pass-through"})
        elif op == "reset":
            if stream is None:
                _error(request_id, "unknown-stream", "request rejected")
                continue
            stream.generation += 1
            stream.next_sequence = 0
            stream.payload_bytes = 0
            _write_frame({"id": request_id, "op": "result", "streamId": stream_id, "generation": stream.generation, "backend": "fake-pass-through"})
        elif op == "release":
            streams.pop(stream_id, None)
            _write_frame({"id": request_id, "op": "result", "streamId": stream_id, "backend": "fake-pass-through"})
    return 0


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--daemon", action="store_true")
    parser.add_argument("--fake", action="store_true")
    args = parser.parse_args()
    raise SystemExit(run(args.fake))
