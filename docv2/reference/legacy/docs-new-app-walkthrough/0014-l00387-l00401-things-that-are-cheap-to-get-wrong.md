## Things that are cheap to get wrong

- Keep dev artifacts out of the repo. `engine/stage.ts` copies the package
  directory wholesale, skipping only `.git`, `node_modules`, `.DS_Store` — a
  stray upstream clone or `.venv` collides with the engine's own `sources[]`
  fetch.
- Do not add the id to `lib/appstore.ts`. Manifest apps are discovered by the
  registry.
- Measure **fresh** input (`input_tokens − cached_input_tokens`) and hold cache
  state constant when comparing turns. Comparing a cold run against a warm one
  inverts the result.
- Third-party licences: state plainly what the package redistributes and what it
  only downloads at install onto the user's own machine. They are different acts
  under most source-available licences.

