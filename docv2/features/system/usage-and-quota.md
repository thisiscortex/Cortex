# Usage and quota

Usage scans provider/session evidence, attributes models/tokens/cost and
aggregates dashboards. Provider-reported context/quota is labelled differently
from estimates. A last-observed quota reading is not billing/auth proof.

Owners: `lib/usage/`, usage APIs/components, provider quota adapters and
`lib/message-usage.ts`.

Verify: scanner spot-checks, aggregation math, provider-home isolation and UI
states for unknown/estimated/stale values.
