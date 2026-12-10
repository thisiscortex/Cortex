# Codex Realtime Voice Architecture (Speech-to-Speech)

> **Wikilinks**: [[INDEX]] | [[local_live_voice]] | [[local_engines]] | [[architecture_and_runtime]]  
> **Tags**: `#voice/codex-realtime` `#voice/webrtc` `#codex-app-server` `#relay-tools`

## 1. Overview & Purpose
**Codex Realtime Voice** is an ultra-low-latency Speech-to-Speech architecture combining **WebRTC** (direct media transport to OpenAI API for mic/synthesized audio) with **Codex App-Server Protocol** (turn control, tool execution, reasoning).

For Codex sessions, speech and tool execution share the main thread. For other providers (Claude, Antigravity, Grok, Kimi, Local), the system creates a dedicated, ephemeral **Codex Speech Relay Thread** for voice, delegating code execution to the durable provider session via `cortex_relay.execute_task`.

---

## 2. Dual-Transport WebRTC & App-Server Architecture

```mermaid
flowchart TD
    subgraph Client["Client Browser (Renderer)"]
        MicStream["Microphone Audio Stream"]
        AudioPlayback["Web Audio Playback (<audio> + DSP)"]
        RealtimeClient["lib/voice/codex-realtime-session.ts"]
    end

    subgraph DirectCloud["Direct Cloud WebRTC Transport (Media Only)"]
        OpenAIWebRTC["OpenAI Realtime WebRTC Endpoint"]
    end

    subgraph ControlTransport["Next.js & App-Server Control Transport (Events Only)"]
        AppServerRoute["app/api/voice/realtime/"]
        CodexAppServer["Codex App-Server (Non-pooled process)"]
        RelayHost["cortex_relay.execute_task Tool Handler"]
    end

    subgraph DurableEngine["Durable Provider Engine"]
        TargetEngine["Target Provider Engine (Claude / Antigravity / Grok / Kimi)"]
    end

    MicStream -->|WebRTC PCM Media| OpenAIWebRTC
    OpenAIWebRTC -->|WebRTC PCM Audio| AudioPlayback
    
    RealtimeClient <-->|WebSockets JSON-RPC Events| CodexAppServer
    AppServerRoute <--> CodexAppServer
    CodexAppServer -->|Call Relay Tool| RelayHost
    RelayHost -->|Run Engine Turn| TargetEngine
```

---

## 3. Delegation & Safety Controls

### A. The Relay Tool (`cortex_relay.execute_task`)
- **Safety Policy**: The voice relay thread is configured `read-only`/`never`, clearing inherited MCPs to prevent unintended file modifications.
- When users request code modifications via voice, the speech assistant invokes `cortex_relay.execute_task`.
- The Relay Host ([`lib/voice/realtime-relay-tools.ts`](file://<repo-root>/lib/voice/realtime-relay-tools.ts)) validates requests, de-duplicates by turn, and delegates work to the primary provider engine via `getEngine(provider).runTurn()`.

### B. Native Session Turn Gate
- [`lib/session-turn-gate.ts`](file://<repo-root>/lib/session-turn-gate.ts) serves as a process-global mutex lock.
- Ensures typed composer sends, voice relay execution, and context compaction operations never collide on the same session.

---

## 4. Primary Implementation Files & Symbol Map

| Component | Absolute Path | Key Symbols & Responsibilities |
|---|---|---|
| Realtime Session Holder | [`lib/voice/codex-realtime-session.ts`](file://<repo-root>/lib/voice/codex-realtime-session.ts) | `CodexRealtimeSession`, manages WebRTC session lifecycle and app-server socket connection. |
| Relay Tool Handler | [`lib/voice/realtime-relay-tools.ts`](file://<repo-root>/lib/voice/realtime-relay-tools.ts) | `executeRelayTask()`, defines and validates `cortex_relay.execute_task` delegation tool. |
| Session Turn Gate | [`lib/session-turn-gate.ts`](file://<repo-root>/lib/session-turn-gate.ts) | `acquireSessionGate()`, process-global mutex locking voice and typed turn collisions. |
| Native Turn Gate Adapter | [`lib/voice/realtime-native-turn-gate.ts`](file://<repo-root>/lib/voice/realtime-native-turn-gate.ts) | Turn gate adapter for native Codex voice turns. |
| Realtime Event Routes | [`app/api/voice/realtime/`](file://<repo-root>/app/api/voice/realtime/) | HTTP POST routes `start`, `events`, `stop`. |
| Realtime Verification Test | [`scripts/verify-codex-realtime-voice.ts`](file://<repo-root>/scripts/verify-codex-realtime-voice.ts) | Verification script testing WebRTC app-server voice workflow. |

---

## 5. Protocol Events & Stop Control

### Key Control Routes:
- `POST /api/voice/realtime/start`: Initializes WebRTC SDP offer/answer session and issues bearer tokens.
- `GET /api/voice/realtime/events`: Server-Sent Events (SSE) stream tracking tool calls, transcriptions, and reasoning.
- `POST /api/voice/realtime/stop`: Triggers emergency stop, closing WebRTC host and terminating app-server processes.

### Edge Case Handling:
- **Client Disconnect**: If WebSocket disconnects unexpectedly, idle sweep daemons terminate abandoned app-server processes after activity timestamp timeouts.

---

## 6. Verification Commands

```bash
# 1. Typecheck TypeScript
bunx tsc --noEmit

# 2. Verify Codex Realtime Voice Relay Tool
bun run verify:codex-realtime-voice

# 3. Verify realtime event relay filtering
bun run verify:realtime-relay
```
