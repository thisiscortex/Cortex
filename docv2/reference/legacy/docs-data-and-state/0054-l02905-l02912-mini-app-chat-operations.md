## Mini app chat operations

`mini_app_*` operations live only in the Next server's memory
(`lib/mini-app-agent/operations.ts`), bound to the session that started them and
kept for one hour. A restart forgets them; durable truth stays in the Builder
release job, the installed-apps index and the Mini app source index. No new file,
token or setting is stored.

