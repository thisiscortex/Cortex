### Messenger compatibility packages (API 1.15)

The WhatsApp/Telegram migration retains Core-owned UI/lifecycle routes and
legacy state paths while moving worker code/dependencies/browser to
`thisiscortex/cortex-messenger-runtime`. The install qualification harness belongs to that repo; Core keeps a thin
launcher for its existing verification command. Two artifact wrappers are required;
Telegram must not include the WhatsApp browser tree. Both require
`cortexApiRange >=1.15 <2` for receipt-bound launch, lifecycle draining and
private keyed session-map IPC. This is a first-party compatibility contract,
not a general app-facing messenger permission or provider command API.

