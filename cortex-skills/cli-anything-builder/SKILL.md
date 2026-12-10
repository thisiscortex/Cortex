---
name: cli-anything-builder
description: Build, refine, test, validate, or import a CLI-Anything harness for software source code.
requires: A local source checkout, Python 3.10+, and a real automation backend for qualification.
---

## Always

Treat CLI-Anything as a coding methodology, not a deterministic generator. Read
the target repository instructions first. Stay on its current branch and HEAD;
never create or switch a branch or worktree unless the user explicitly requests
that operation. Preserve dirty and unrelated files.

Do not install packages globally, edit shell profiles, write provider homes,
publish to PyPI/GitHub/CLI-Hub, or claim a generated harness is trusted. A
generated harness becomes available to Cortex only after explicit validation
and import through the CLI-Anything tools manager.

Use the real target application, its supported scripting/API surface, or its
native renderer. Do not silently replace the application with a toy Python
implementation. Distinguish unit/package tests from real-backend proof.

## Details

Supported modes:

1. **Build** — analyze source and backend, write the harness, plan tests before
   test code, implement JSON output and safe one-shot commands, then package and
   verify it in an isolated environment.
2. **Refine** — inventory current commands/tests, present a scoped gap report,
   and add a coherent capability set without silently breaking existing calls.
3. **Test** — run unit, installed-entrypoint, artifact validation, and the real
   backend separately; an exit code alone is not artifact proof.
4. **Validate** — check subprocess argv boundaries, path containment, secrets,
   JSON errors, destructive/network command classification, package metadata,
   skill content, license, and version consistency.
5. **Import** — use Cortex's CLI-Anything manager only after the user reviews
   the evidence. Never add a local harness directly to the trusted catalog.

Canonical output shape:

```text
<software>/agent-harness/
  <SOFTWARE>.md
  setup.py or pyproject.toml
  cli_anything/<software>/
    README.md
    __init__.py
    __main__.py
    <software>_cli.py
    core/
    utils/
    skills/SKILL.md
    tests/{TEST.md,test_core.py,test_full_e2e.py}
```

Required report:

- target and source revision;
- backend/source-of-truth call path;
- state owner and trust boundaries;
- commands and capabilities implemented;
- files changed;
- exact verification commands and outcomes;
- real-backend evidence and unsupported gaps;
- generated versus qualified status.

The audited upstream methodology baseline is HKUDS/CLI-Anything commit
`34f519533bc175d2fe287ab8316b0dd99bb9cc43`. If the full upstream methodology
is not locally available, stop before inventing its detailed templates; use
this Cortex guide for safety and ask the user whether to acquire the pinned
source for a full build.
