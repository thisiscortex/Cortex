# cortex-app-probe

A miniature App Store app, used by `verify:appstore-engine` to exercise the
install lifecycle without Docker, a network, or a real product.

It is shaped like the app repositories the App Store expects: a manifest at the
root, a compose file, Cortex-owned config to materialise, and a declared secret.
Keeping it here rather than mocking the manifest inline means the engine is
always tested against a package that has to pass the real validator.
