---
name: local-llm
description: Install and verify local language models through Cortex's allowlisted Local LLM host capability, with an explicit confirmation before downloads.
---

## Always

Use the first-party `local_llm_plan_install`, `local_llm_confirm_install`,
`local_llm_install_status`, and `local_llm_cancel_install` tools when they are
available. Never replace them with shell commands, `curl`, `ollama pull`, an
arbitrary URL, or a guessed model identifier.

Planning is read-only. After reading a plan, show the user the selected
runtime, exact model ID, warnings, and activation choice. Do not call
`local_llm_confirm_install` until the user explicitly confirms that exact plan.

## Details

Model names are runtime-specific. A friendly request such as
“cài Qwen3.8-27B” may resolve to a runtime-specific Hugging Face-backed model
ID: LM Studio uses `qwen/qwen3.8-27b`, Ollama uses a curated `hf.co/...GGUF`
reference, and llama.cpp uses an exact allowlisted `.gguf` URL. If more than
one runtime is possible, ask the user to choose instead of guessing. A missing
or unreachable runtime is a setup issue, not permission to install arbitrary
software.

Installation returns a job ID and runs in the background. Poll
`local_llm_install_status` when the user asks for progress or when the job
needs verification. Use `local_llm_cancel_install` only for an explicit user
request to stop the download.

Activation is separate from installation. Keep `activate` false unless the
user explicitly asks to make the new model active/default. Only report success
after the job says the model was installed and discovered. Treat a failed or
missing tool-calling probe as a warning: text generation may still work, but
the model may not be reliable for Cortex tools.
