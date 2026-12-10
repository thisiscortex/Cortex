## Context and current boundary

- Cortex's legacy CapForge r8 source boundary is 313 manifest-owned files,
  about 3.7 MiB on disk. The separate runtime descriptor represents about
  2.2 GB of downloads and 6.3 GB installed; moving only source saves none of
  those runtime bytes.
- The new staging tree preserves the exact frozen upstream and reviewed
  renderer overlay, derived backend, runtime descriptor, fixture hashes and
  third-party notices. `diff -qr` against Cortex's `addons/capforge` passed.
- A repeatable repository-owned build stages 245 frozen files plus 15 overlay
  operations, installs the pinned npm lock only in build scratch, and compares
  the built UI with the existing r8 renderer manifest. It produces a
  deterministic 282,283-byte archive, SHA-256
  `e796b63c87e9ce0187dd52dfb2b734e38164d3bb0e107b0263374baf0e3c2f18`.
  The four output files total 1,525,238 bytes; the temporary build dependency
  tree occupied about 471 MiB. This is build-pipeline evidence, not a current
  end-user install-time saving: Core still performs its offline renderer build.

