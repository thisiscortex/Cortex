# Local Live Voice Pipeline (STT & TTS) Architecture

> **Wikilinks**: [[INDEX]] | [[architecture_and_runtime]] | [[codex_realtime_voice]] | [[local_engines]]  
> **Tags**: `#voice/local` `#voice/stt-tts` `#mlx-whisper` `#pocket-jarvis` `#audio` `#dsp`

## 1. Overview & Purpose
Cortex features a **100% Local** realtime voice pipeline, ensuring complete privacy by eliminating the need to transmit audio PCM data to any remote speech cloud.

The pipeline comprises:
1. **Speech-to-Text (STT)**: A persistent Python daemon `stt_daemon.py` providing automatic voice detection and transcription. On Apple Silicon (macOS 13.5+), it prefers MLX Whisper Small (`mlx-community/whisper-small-mlx`). On Intel Macs and other platforms, it automatically uses OpenAI Whisper `small`.
2. **Text-to-Speech (TTS)**: Pocket Jarvis 3 daemon (`tts_pocket.py`) synthesizing natural Jarvis voice audio from text replies with low latency.
3. **Web Audio DSP Pipeline**: Digital Signal Processing chain (Cinematic Filter, Room Impulse Response, SoundTouch pitch-preserved tempo) producing a distinct Jarvis robot voice profile.

---

## 2. Audio Pipeline & Data Flow Architecture

```mermaid
flowchart TD
    subgraph Capture["Capture & STT Phase"]
        Mic["Microphone Input"]
        VAD["MicVAD (250ms Silence Window, 500ms Grace, Max 60s)"]
        BridgeWS["Electron Loopback WS Bridge"]
        STTDaemon["scripts/stt_daemon.py (MLX / OpenAI Whisper)"]
        Composer["Composer Input Field"]
    end

    subgraph Turn["LLM Turn Execution"]
        LLMTurn["Engine Turn Execution (Claude, Codex, Antigravity...)"]
        SentenceBuffer["Sentence Buffer (Max 480 chars)"]
    end

    subgraph Synthesis["Synthesis & Playback Phase"]
        TTSDaemon["scripts/tts_pocket.py (Pocket Jarvis 3 Model)"]
        WebAudioDSP["Web Audio DSP (Cinematic Filter + IR Tail)"]
        Speaker["Speaker Output"]
    end

    Mic --> VAD
    VAD -->|WebSockets Raw PCM| BridgeWS
    BridgeWS --> STTDaemon
    STTDaemon -->|Transcribed Text| Composer
    Composer --> LLMTurn
    LLMTurn -->|Assistant Reply Text| SentenceBuffer
    SentenceBuffer --> TTSDaemon
    TTSDaemon -->|Framed PCM Stream| WebAudioDSP
    WebAudioDSP --> Speaker
```

---

## 3. Detailed Component Breakdown

### A. Speech-to-Text (STT) Daemon
- **Implementation File**: [`scripts/stt_daemon.py`](file://<repo-root>/scripts/stt_daemon.py)
- **VAD Processing**: Starts with a 250ms silence window and adds a 500ms continuation grace so pauses during thought do not prematurely cut off utterances. Maximum continuous utterance is 60 seconds.
- **Language Detection**: Performs automatic per-utterance language identification across Whisper's language set and reports confidence.
- **Managed Virtual Environment**: Resides at `Electron userData/voice-stt/`. Provisioned/repaired via `--install` without modifying the system Python installation.

### B. Text-to-Speech (TTS) Pocket Jarvis
- **Implementation File**: [`scripts/tts_pocket.py`](file://<repo-root>/scripts/tts_pocket.py)
- **Model Storage**: Model weights and Safetensors downloaded from checksummed dedicated GitHub Releases and stored locally.
- **Streaming Playback**: Returns framed PCM audio chunks while synthesizing, enabling early phrase playback without waiting for complete text synthesis.

### C. Cinematic Web Audio Filter & SoundTouch
- **Implementation Files**: [`lib/voice/cinematic-filter.ts`](file://<repo-root>/lib/voice/cinematic-filter.ts) and [`lib/voice/impulse-response.ts`](file://<repo-root>/lib/voice/impulse-response.ts)
- DSP audio graph combining Compressor, EQ, subtle Saturation, and Room Impulse Response tail.
- Supports SoundTouch AudioWorklet pacing audio at a calm 0.85x tempo with pitch preservation.

---

## 4. Primary Implementation Files & Symbol Map

| Component | Absolute Path | Key Symbols & Responsibilities |
|---|---|---|
| STT Python Daemon | [`scripts/stt_daemon.py`](file://<repo-root>/scripts/stt_daemon.py) | Speech recognition daemon (MLX/Whisper). |
| STT Provisioning | [`scripts/provision-realtime-stt.sh`](file://<repo-root>/scripts/provision-realtime-stt.sh) | Setup/repair script for STT venv on macOS. |
| TTS Python Daemon | [`scripts/tts_pocket.py`](file://<repo-root>/scripts/tts_pocket.py) | Pocket Jarvis 3 speech synthesis process. |
| Voice Main Controller | [`electron/voice-main.js`](file://<repo-root>/electron/voice-main.js) | `startVoiceDaemon()`, manages WebSocket bridge in Electron. |
| Voice Domain Library | [`lib/voice/`](file://<repo-root>/lib/voice/) | Model routing, VAD capture, TTS config, and DSP filter. |
| Voice UI Components | [`components/VoiceTurnBubbles.tsx`](file://<repo-root>/components/VoiceTurnBubbles.tsx) | Renders voice turn speech bubbles and waveform indicators. |

---

## 5. Protocols & Status Diagnostics

The IPC method `window.claudeSessions.voice.getConnection()` returns diagnostic status:
```json
{
  "state": "ready",
  "engine": "mlx",
  "model": "mlx-community/whisper-small-mlx",
  "warm": true
}
```
Recognized setup errors on UI:
- `mlx_not_installed` / `whisper_not_installed`: Renders **Install speech model** CTA.
- `python_missing`: Links to Python 3.12 setup instructions.
- `model_missing`: Re-downloads missing model weights.

---

## 6. Verification & Audio Testing

```bash
# 1. Typecheck TypeScript
bunx tsc --noEmit

# 2. Verify Live Voice protocol integrity
bun run verify:realtime-voice

# 3. Test Cinematic Filter DSP audio graph
bun run verify:cinematic-filter
```
