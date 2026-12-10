---
name: builder-release
description: Calculate Cortex Builder release candidates, run preflight, request publish or retry, and read authoritative confirmation and job state.
---

## Always

Publishing and retrying require a later explicit user text or voice confirmation after the exact repository, tag, and commit have been presented. Never confirm in the same turn that creates the request, and never claim publication from a pending confirmation; call `get_job` for authoritative readback.

## Details

Call `get_status` and `get_release_candidate` before release work. Run `run_preflight` against the exact synchronized candidate and surface every blocking failure.

Use `request_publish` or `request_retry` only when the user requested that operation and the candidate/preflight state matches. These calls create a short-lived pending confirmation; they do not publish directly.

Call `get_confirmation` to report the exact pending target. On a later explicit confirmation, verify that target and call `confirm_publish`; on an explicit cancellation, call `cancel_publish`. Then call `get_job` and report the real job state. Use `stop_job` only when the user explicitly asks to stop the Builder release process; stopping the agent turn and stopping a release job are separate operations.

Do not expose Builder credentials, signing paths, bridge tokens, or raw secret-bearing output.
