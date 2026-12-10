# Pocket English release model

The ignored binary assets are materialized with
`scripts/provision-pocket-model.mjs` and published as the versioned
`Pocket-English-model.tar.gz` asset in
[`thisiscortex/pocket-tts-model-weight-dist`](https://github.com/thisiscortex/pocket-tts-model-weight-dist).
They are not part of `Cortex.app`, Git history, or normal Cortex app releases.
The installer downloads the fixed `pocket-tts-v2.1.0-english-1` release,
accepts only the pinned checksums below, and `scripts/tts_pocket.py` verifies
them again before loading Pocket in forced offline mode.

| Asset | Revision | SHA-256 |
| --- | --- | --- |
| `model.safetensors` | `kyutai/pocket-tts` `39592ff23c9ef80098bb74895d104c26275fe2c9` | `473f47d99560bd50eb8b4509d3cacfe7f316ab20bdca86505403a2e6a936a6e9` |
| `tokenizer.model` | `kyutai/pocket-tts-without-voice-cloning` `d29db7978e464fb90cb3359ee0c69a273b9142cc` | `d461765ae179566678c93091c5fa6f2984c31bbe990bf1aa62d92c64d91bc3f6` |

Model attribution: [Pocket TTS by Kyutai](https://huggingface.co/kyutai/pocket-tts),
licensed under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/).
Creating or replacing the dedicated asset needs an `HF_TOKEN` that has accepted
the model card's access conditions if its verified build cache is absent. That
credential is only used by the publisher; end users download the public asset,
never sign in to Hugging Face, and do not need Git LFS.
