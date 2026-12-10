## Shared local models (API 1.9)

An app that uses local weights may declare `models` and request the smallest
matching permission. Every declaration is a pin and an allowlist entry: the
app later passes only `modelId` to the host, never a URL, repository, hash, or
destination path.

```jsonc
{
  "cortexApiRange": ">=1.9 <2",
  "models": [{
    "id": "whisper-large",          // app-local lowercase handle
    "store": "hf",
    "repo": "openai/whisper",
    "revision": "<40-character commit SHA>",
    "files": ["config.json", "model.safetensors"],
    "sizeBytes": 1550000000,
    "required": true                 // ensure before app services start
  }],
  "permissions": ["models:ensure", "models:ollama"]
}
```

`store:"ollama"` declares `{id,store,name,sizeBytes,required}`. Loose
`gguf`, `ggml`, and `whisper-pt` declarations instead pin
`{url,fileName,sha256}`; their URL hosts and extensions are allowlisted by
Cortex. A model is shared by its canonical store key, not the app-local id.
The host SDK exposes `host.models.ensure(id)`, `host.models.status(id)`, and,
with `models:ollama`, `host.ollama.lease()`/`release(leaseId)`. Required model
downloads happen before startup, but every required or optional declaration is
registered as this app's usage claim after the install qualifies. Uninstall
never removes shared weights automatically.

The stack environment includes `CORTEX_MODELS_HF_HUB_CACHE`,
`CORTEX_MODELS_OLLAMA_DIR`, `CORTEX_MODELS_GGUF_DIR`, `CORTEX_MODELS_GGML_DIR`, and
`CORTEX_OLLAMA_BASE_URL`. They are pointers, not credentials. Do not redirect
`HOME` or create a private model root; map the relevant pointer into your
runtime only when that runtime needs it. Direct writes to the shared Ollama
directory are reserved for an explicit, user-confirmed migration from a legacy
private app store; the migration must refuse collisions rather than overwrite
another consumer's files.

This is the checklist an agent (or engineer) follows to add a **new** product to
the Cortex App Store, and the release flow that ships updates to it afterward.
It documents the pattern GitNexus was migrated onto (`f08329e` and the four
commits before it) and that OpenBot already follows. **Do not add a new
product the old way** — see "Two systems" below.

For a worked example taken end to end — with the failures that actually fire and
the verification rungs that catch each one — see
[`NEW_APP_WALKTHROUGH.md`](NEW_APP_WALKTHROUGH.md). For the store icon every app
needs before it is published, see [`NEW_APP_ICON.md`](NEW_APP_ICON.md).

