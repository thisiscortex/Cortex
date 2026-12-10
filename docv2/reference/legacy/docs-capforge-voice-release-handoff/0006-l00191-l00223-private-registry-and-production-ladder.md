## Private registry and production ladder

The hosted `thisiscortex` project must map app id `capforge` to the numeric
repository ID returned by:

```sh
gh api repos/thisiscortex/cortex-app-capforge --jq '.id'
```

The previous deployment of that mapping was blocked; fix the deployment before
changing Cortex Core. The signed registry entry must use the private GitHub API
release-asset URL, exact bytes/SHA-256, allowed redirect hosts, and
`authorization: github-source-token` for `capforge`. Sign with the external
Ed25519 key, run the registry and GitHub-source-token verifiers, deploy, then
read back both live endpoints. A local file or successful Vercel build is not
live registry proof.

Continue the remaining production ladder with no
`CORTEX_APP_SOURCE_CAPFORGE` override. Step 1 and a native-health/CLI-read/final
uninstall subset of steps 4–6 have passed in an isolated production-path run;
the real UI/provider/update cases remain pending:

1. Clean signed-registry install.
2. Open from the Store and complete one real WhisperX transcription.
3. Playback, word seek, transcript edit, SRT/VTT export, close/reopen, and
   checkpoint recovery.
4. Headless MCP list/read plus an approval-gated mutation from a real provider
   turn.
5. Same-version repair, N to N+1 update, busy-job refusal, failed-update
   rollback, restart, Deactivate, reinstall, and final uninstall.
6. Confirm jobs and user exports follow the declared retention policy and that
   shell, daemon, sockets, and ports are gone after idle/uninstall.

