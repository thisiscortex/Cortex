### TradingView startup regression release gate

`build:standalone` first runs `verify:trading-safety`. The macOS and Windows
release workflows additionally run `node scripts/verify-trading-safety-packaged.mjs
<unpacked-app>` against the copied payload before publication. A stale
launcher fails even when the checkout source is correct. Physically qualify a
disposable old installation through Update/relaunch with TradingView closed:
ordinary fresh/resumed chats and auxiliary clients leave it closed, while one
explicit named live-chart request can still connect. Code-only migration does
not restart trading services or rewrite credentials/provider registry versions.

