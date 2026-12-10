# cortex-app-serve

The second fixture app, for the `npm-pin` strategy and for services Cortex has
to start itself.

`cortex-app-probe` is a compose stack, and compose owns its containers'
lifecycle. This one owns nothing: the engine installs a pinned package, then
spawns `server.mjs` and supervises it. That difference is the whole point —
without a second shape, the engine would quietly become docker-shaped.

Its `server.mjs` is real and is really started, so the pid handling, the
ownership check and the health wait are exercised against a process rather than
a stub.
