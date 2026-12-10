### Local model runtime

| Route | Method | Responsibility |
|---|---|---|
| `/api/models` | GET, DELETE | GET: machine-wide model inventory: shared stores (Hugging Face, Ollama, Whisper, GGUF, GGML), copies private to an App Store app's `data/`, duplicate bytes, and ledger/feature consumers. Never reads outside those roots and never follows symlinks. DELETE `{ key, force? }`: removes the model's shared copies only (HF repo dir, Ollama via its own `/api/delete`, loose files in Cortex-owned or llama.cpp dirs; never LM Studio's store or an app's `data/`). Requires the `x-cortex-models: 1` intent header plus a same-origin loopback `Origin` (`lib/models/request-security.ts`), else 403. A model still claimed answers 409 `model_in_use` with its consumers, and the renderer retries with `force` only after a second confirmation. |
| `/api/models/ollama` | GET | Read-only status of the shared Ollama (`lib/models/ollama-service.ts`): installed, reachable, loopback base URL, and which apps/features hold a lease. Never starts or installs it. |
| `/api/local-llm/config` | GET, POST | Read/write local runtime configuration. |
| `/api/local-llm/status` | GET | Report local runtime and model readiness. |
| `/api/local-llm/discover` | GET | Discover compatible local endpoints/runtimes. |
| `/api/local-llm/models` | GET | List available models. |
| `/api/local-llm/install` | POST | Install/start runtime dependencies. |
| `/api/local-llm/install-model` | POST | Install a selected model. |
| `/api/local-llm/start` | POST | Start the configured runtime. |
| `/api/local-llm/probe-tools` | POST | Test tool-calling compatibility. |
| `/api/local-llm/agent` | POST | Scoped Cortex MCP action boundary for Local LLM plan, confirm, status, and cancel operations. Requires `X-Cortex-Capability` and `X-Cortex-Capability-Session`; it accepts no arbitrary command, endpoint, or credential. |

