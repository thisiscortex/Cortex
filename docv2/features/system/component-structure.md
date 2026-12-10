# React component structure

New UI belongs under `components/<feature>/` with focused components/hooks and
co-located module CSS. `components/SessionsApp.tsx`, `ChatView.tsx`,
`SettingsModal.tsx` and other coordinators compose feature owners; they are not
default homes for new behavior.

Extract by stable responsibility, preserve effect/state ownership and avoid
wrapper-only files. A moved effect needs a mounted real-runtime regression, not
just typecheck.

Owners: `AGENTS.md` component budget section, `docv2/source/README.md` and the
nearest existing feature directory.

Verify: typecheck, focused feature verifier and real UI behavior for extracted
effects/focus/native integration.
