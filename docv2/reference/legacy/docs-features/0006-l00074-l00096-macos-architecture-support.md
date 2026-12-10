## macOS architecture support

The code supports distinct Apple Silicon and Intel release artifacts for
Cortex/W3I on macOS 12+. Public Intel rollout still requires CI and physical
Intel acceptance; see `plans/intel-mac-support/README.md` for current evidence.
An installer arch override is test-only and requires local artifacts.

| Capability | Intel behavior |
| --- | --- |
| Provider chat, sessions, terminal, internal browser, MCP, App Store and updater | Core x64 artifact; publish requires both architecture zips. Apps still need their own x64 package. |
| Cortex Builder / Cortex target | Builds both zips; recommends 16 GB RAM and 25 GB free disk. arm64 is static-only when built on Intel. |
| CapForge, CallBot and Call Audio | Apple Silicon reason on the card, install disabled and API install/update rejected before download. CallBot Builder target remains Apple Silicon-only. |
| Live voice STT | Managed Python/OpenAI Whisper fallback, with Intel torch 2.2.2, NumPy 1.x, Numba 0.60 and llvmlite 0.43 constraints; prebuilt arm64 voice artifacts are never selected. |
| Pocket TTS | Provisioning/model download skipped and install UI disabled; hosted TTS remains available. |
| LM Studio | Automatic installation disabled; llama.cpp remains available. |

`lib/platform-support.ts` owns the Intel feature policy. Renderer copy uses
`platformSupport` messages in English, Vietnamese and French.

This is the product capability inventory. It describes shipped behavior in the
current code, not the aspirations in `plans/`. File ownership is summarized here
and detailed in `CODEBASE_MAP.md`.

