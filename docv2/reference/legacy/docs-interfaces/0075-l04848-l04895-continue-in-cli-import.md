### Continue-in-CLI import

`POST /api/conversation-projects/import` accepts:

```json
{
  "source": "chatgpt | claude | gemini | grok-web",
  "conversationId": "provider conversation id",
  "targetDirectory": "optional exact project folder"
}
```

Direct callers may use the legacy `parentDirectory` instead of
`targetDirectory`, never both. `parentDirectory` creates a new title-derived
child project. `targetDirectory` uses that exact existing-or-new directory as
the project cwd and atomically stores each archive under
`.cortex/conversation-imports/` without replacing existing project files or
earlier archives. Without special `Accept` negotiation the response remains JSON
containing `projectPath`, `archivePath`, a generated `bootstrapPrompt`, a compact
archive descriptor, and the full import report. Asset failure can be a successful
partial import and is represented in `report`/`completeness`. Gemini and Grok.com use the desktop
web-history bridge, so those sources can return their existing
`WEB_HISTORY_DESKTOP_REQUIRED`, login-required, and rate-limit codes instead of
a generic importer failure.

`Accept: application/x-ndjson` opts into streamed progress:

```json
{"type":"progress","stage":"fetching","source":"chatgpt"}
{"type":"progress","stage":"preparing","messages":42,"totalAssets":7}
{"type":"progress","stage":"downloading","completedAssets":3,"totalAssets":7,"downloadedAssets":3,"failedAssets":0,"downloadedBytes":928112}
{"type":"progress","stage":"writing"}
{"type":"progress","stage":"verifying"}
{"type":"progress","stage":"finalizing"}
{"type":"done","result":{"projectPath":"...","bootstrapPrompt":"...","archive":{},"report":{}}}
```

Rules:

- validation failures before streaming starts remain ordinary non-2xx JSON
  responses;
- once the NDJSON response begins, operational failures use exactly one
  terminal `{"type":"error","error":"...","code?":"...","actionUrl?":"..."}` event;
- successful streams use exactly one terminal `done` event; and
- unknown event types are forward-compatible, but malformed known event payloads
  or a stream that ends without `done`/`error` must be treated as a client-side
  failure.

