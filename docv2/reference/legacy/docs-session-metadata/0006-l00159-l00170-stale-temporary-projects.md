## Stale temporary projects

`readProviderCatalogProjects()` drops projects left behind in OS temp folders
that no longer exist (`lib/session-metadata/temp.ts`): realtime voice relays,
scratch checks and test runs. Only projects whose slug starts with a temp
root's slug (`/tmp`, `/var/folders`, `os.tmpdir()`, their `/private` spellings,
`%TEMP%`) are resolved, so the cost stays small (about 35 ms over 147 Codex
projects). A temp project whose folder still exists stays listed, and a project
whose recorded folder is outside the temp roots stays even if its slug looks
similar. Provider files are not deleted; the project reappears if its folder
does.

