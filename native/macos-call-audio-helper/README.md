# Cortex macOS Call Audio Helper scaffold

This Swift executable is the native fallback boundary for a macOS call-audio
pipeline. It is deliberately not a call controller or audio driver.
The source does not launch, script, inspect, or automate Phone or FaceTime; it
does not change default devices or per-app routes; it does not accept device
names, PIDs, bundle IDs, paths, URLs, or PCM payloads from its protocol.

The stable endpoint identities are opaque and fixed:

| Product role | UID |
| --- | --- |
| GPT/TTS virtual output | `com.local.cortex.call-audio.ai-voice` |
| User-selected virtual phone microphone | `com.local.cortex.call-audio.phone-mic` |
| User-selected Phone output | `com.local.cortex.call-audio.call-output` |
| Browser exact capture input | `com.local.cortex.call-audio.call-capture` |

Those UIDs must be supplied by a separate, signed Cortex-owned audio-driver
artifact. This helper neither installs nor verifies that artifact.

## Build and self-test

Use an external scratch directory so generated Swift build products do not land
in the source tree:

```bash
swift build --scratch-path /private/tmp/cortex-call-audio-helper-build
swift run --scratch-path /private/tmp/cortex-call-audio-helper-build cortex-call-audio-helper --self-test
node verify.mjs
```

`--self-test` generates a 997 Hz, 100 ms tone in memory, reports only bounded
summary metrics/checksum, and discards the samples. It sends no media to a
device, writes no PCM, makes no network request, and does not create a process
tap. `verify.mjs` builds into `/private/tmp` by default and checks this self-test
plus authenticated stdio, pre-session rejection, replay rejection, idempotent
logical teardown, duplicate-key rejection, response HMACs, and that `connect`
remains fail-closed.

It additionally makes a separate
`-DCORTEX_EXPERIMENTAL_PHONE_OUTPUT_CAPTURE` build. Its only command is
`--experimental-phone-output-plan`, which reports the runtime gate and proves
that merely building or probing did not launch Phone or activate audio objects.
The experimental binary contains a public process tap, private aggregate, and
IOProc route, but activation also requires `CORTEX_CALL_AUDIO_LIVE_CAPTURE=1`
in the authenticated helper process.

## Authenticated stdio protocol

The production entrypoint is `--stdio`, authenticated with a 32-byte base64url
secret placed in `CORTEX_CALL_AUDIO_HELPER_TOKEN` by the Electron-owned parent.
The helper reads and unsets that variable at startup; the secret is never
accepted through argv or returned in a response.

Every request and response is one UTF-8 JSON object terminated by `\n`. Input
is bounded to 16 KiB per complete line; the helper fails closed if queued stdin
input exceeds 64 KiB after a pipe read. Objects
must have the exact documented key set; unknown keys, duplicate/replayed member
names or request IDs, malformed base64url, numeric boolean substitutes,
unrecognized operations, and unauthenticated requests are rejected. There is
no listener or socket: the Electron-owned parent must spawn the process and
retain both stdio handles.

The parent must first send this exact-key request:

```json
{"version":1,"id":"hello-1","op":"hello","clientNonce":"<32-byte-base64url>","proof":"<32-byte-base64url>"}
```

`proof` is `base64url(HMAC-SHA256(token,
"cortex-call-audio-helper/v1|hello|<id>|<clientNonce>"))`. A successful response
contains a fresh 32-byte `sessionId` and 32-byte `serverNonce`, both base64url.
Every later request has exact keys `version`, `id`, `op`, `sessionId`,
`serverNonce`, and `proof` (plus only the JSON `muted` boolean for `mute`). Its
proof is:

```text
base64url(HMAC-SHA256(token,
  "cortex-call-audio-helper/v1|request|<id>|<op>|<sessionId>|<serverNonce>|<argument>"))
```

`<argument>` is `true` or `false` for `mute`, otherwise `-`. The helper signs
each authenticated response too. Its response proof includes the SHA-256
base64url digest of the sorted-key JSON `result` object (or the error code), so
the proof binds the result payload rather than merely the request ID.

The authenticated host-only operations are:

- `probe`: reports static endpoint identities, process-tap capability, and the
  logical (non-media) route state.
- `self_test`: runs the same in-memory generated-tone check as `--self-test`.
- `prepare`: in the default build, constructs only the in-memory description.
  In the compile-and-runtime-gated build it creates the fixed Phone bundle-ID
  tap, private aggregate containing exact `Cortex AI Voice`, and one IOProc.
- `connect`: starts that exact IOProc only in the doubly gated build; the
  default helper remains fail-closed with `media_relay_unavailable`.
- `mute`: atomically zeroes callback output when true and is idempotent.
- `teardown`: idempotently stops/destroys the IOProc, destroys and reconciles
  the private aggregate, then destroys the process tap.

No operation accepts a caller-selected app, device, UI name, route, path, or
audio bytes. `connect` cannot succeed until a separately reviewed, signed driver
and bounded native PCM relay exist.

## Process-tap boundary

Apple exposes `AudioHardwareCreateProcessTap` from macOS 14.2. A future private
implementation may target only the fixed Phone product role and only when macOS
26's public `CATapDescription.bundleIDs` API is present. It deliberately refuses
the older PID-based alternative. The default helper has no imported Core Audio
activation symbols. The gated fallback source is compiled with:

```bash
swift build --scratch-path /private/tmp/cortex-call-audio-helper-experimental \\
  -Xswiftc -DCORTEX_EXPERIMENTAL_PHONE_OUTPUT_CAPTURE
swift run --scratch-path /private/tmp/cortex-call-audio-helper-experimental \\
  -Xswiftc -DCORTEX_EXPERIMENTAL_PHONE_OUTPUT_CAPTURE \\
  cortex-call-audio-helper --experimental-phone-output-plan
```

The plan command is PCM-free and creates no Core Audio object. For authenticated
stdio activation, the parent must additionally set
`CORTEX_CALL_AUDIO_LIVE_CAPTURE=1`. The controller retains every object ID,
copies only transient callback PCM from tap input to exact-device output,
performs no PCM persistence, and waits boundedly for aggregate disappearance
before destroying the tap. It never launches, scripts, inspects, or configures
Phone/FaceTime.

The preferred route remains the four directional HAL endpoints, because it
lets the user select Phone microphone/output and Chromium select an exact
sink/capture device without a process tap. The tap route remains a fallback and
still requires an audio-capture usage description, system consent, signed
driver installation, and controlled-call verification.
