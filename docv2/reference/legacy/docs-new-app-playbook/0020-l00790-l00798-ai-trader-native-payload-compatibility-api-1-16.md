### AI Trader native payload compatibility (API 1.16)

The existing native AI Trader product remains Core-hosted in this first pass.
Its separately shipped payload declares kind addon, package-only, a reviewed
runtime ABI/hash inventory and no duplicate window/MCP surface. The native
lifecycle/disclosure owns replacement and data cleanup; its private fixed-id
route invokes the generic engine. This is not a general native app framework.
The package owns its real installer/archive/native verifier, while Core retains
its native bridge and inference/financial permission contracts.
