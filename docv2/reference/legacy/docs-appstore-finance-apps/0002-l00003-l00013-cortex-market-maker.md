## Cortex Market Maker

[Cortex Market Maker](https://github.com/thisiscortex/cortex-app-market-maker) is a manifest-driven Cortex app that combines the Kuru MON-USDC market/quote engine with local Laya-MLX inference. Release `0.4.0` adds an app-owned fine-tuning data boundary: exact compact Laya inputs are sampled and horizon-labeled below the persistent `appstore/market-maker/data/training` root, never below the replaceable installed package. Release `0.5.0` adds a paired 70/80/90/100 Confidence Lab; later UI releases hide diagnostics by default. Release `0.6.0` adds explicit Laya/Jev Settings, TypeSafe/OpenRouter Jev transports and a primary Realtime/7D/1M P&L chart; `0.6.1`–`0.6.5` harden activation/timing and add configurable confidence. Release `0.7.0` restores full Jev state, reducing-side override and model-book dispatch; `0.7.1` rolls back only replace-per-decision cadence after measured gas loss, restoring five-block/two-tick quote retention while preserving the other parity points. The installed comparison reduced 30-second estimated gas by 72.2%; no real trade was sent.

Collection does not train online, mutate the active checkpoint or automatically promote a model. The app keeps its pinned checkpoint until enough usable training examples exist and a separately reviewed fine-tune improves unseen walk-forward validation/test metrics. Hypothetical fee-aware outcomes do not prove that a post-only order would have filled, and no real transaction is part of dataset verification.

[Vibe-Trading](https://github.com/thisiscortex/cortex-app-vibe-trading) follows
Cortex's [new-app playbook](NEW_APP_PLAYBOOK.md): its own manifest repository,
pinned upstream and installer, using the shared App Store engine and provider
bridge. No Vibe-specific legacy installer or EngineKind is added to core.

