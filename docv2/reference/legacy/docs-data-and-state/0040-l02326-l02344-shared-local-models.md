### Shared local models

| Variable | Purpose |
| --- | --- |
| `HF_HUB_CACHE`, `HUGGINGFACE_HUB_CACHE`, `HF_HOME`, `XDG_CACHE_HOME` | Resolved exactly as `huggingface_hub` does to find the shared Hugging Face hub cache (default `~/.cache/huggingface/hub`); `XDG_CACHE_HOME` also locates openai-whisper's `whisper/` cache |
| `OLLAMA_MODELS` | Shared Ollama model dir when the user set it; default `~/.ollama/models` |
| `CORTEX_MODELS_DIR` | Cortex-owned root for formats with no upstream shared cache (`gguf/`, `ggml/`); default `$XDG_CACHE_HOME/cortex-models`. `ensureModel` writes Hugging Face files into the shared hub cache in `huggingface_hub`'s own blobs/snapshots/refs layout (sha256-verified for LFS files, git-blob-sha1 for small ones), so Python apps load them offline with no second download |
| `OLLAMA_HOST` | Used by the model store only when it points at loopback; pulls and deletes go through that server's API, never by editing its files |
| `CORTEX_MODELS_LEDGER` | Model-consumer ledger path override for isolated verification; default `~/.cortex-ai-sessions/models-ledger.json` |
| `CORTEX_MODELS_HF_HUB_CACHE`, `CORTEX_MODELS_OLLAMA_DIR`, `CORTEX_MODELS_GGUF_DIR`, `CORTEX_MODELS_GGML_DIR`, `CORTEX_OLLAMA_BASE_URL` | Read-only App API 1.9 stack-environment pointers to the machine-wide shared stores and shared loopback Ollama. They are not credentials and do not force an app runtime's cache policy; an app maps an appropriate pointer to its own native variable only after declaring that usage. `CORTEX_MODELS_OLLAMA_DIR` exists for a user-confirmed, collision-safe migration from an app's legacy private store; apps must not otherwise edit or delete the shared store directly. |
| `UV_CACHE_DIR`, `UV_LINK_MODE` | Added to the App Store stack environment (`lib/shared-libs/environment.ts`) as `<data>/shared-libs/uv-cache` and `hardlink`, so every app's uv unpacks a wheel once and hardlinks it into each venv instead of copying torch/numpy per app. Absent only when Cortex's own environment or the app's manifest settings already define the variable (they win). |

The first App API 1.9 consumers preserve ownership boundaries: OpenShorts
mounts the shared Hugging Face Hub cache and leases shared Ollama, pyVideoTrans
maps only `HF_HUB_CACHE` while retaining its other app-private model roots, and
Voicebox keeps the upstream default Hugging Face cache while declaring the
models it may consume. Their uninstall paths release ledger claims and leases,
but never remove shared model bytes.

