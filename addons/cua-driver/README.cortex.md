# Cortex cua-driver metadata

This directory contains only the reviewed metadata and license notices needed
to install `cua-driver` on demand. Cortex does not bundle or execute a driver
from this source directory.

The installer reads `runtime-descriptor.json`, selects the exact current
platform target, downloads only that pinned artifact, verifies its byte count
and SHA-256 digest, applies the bounded archive policy, probes the installed
binary, then records an authenticated receipt and `active.json` pin under the
Cortex state root. Installed state is derived from those disk records and the
expected installed files; it is not an App Store or settings flag.

Every target's artifact declares its own `archiveFormat`. The macOS and Linux
targets ship `tar.gz`; the two Windows targets ship `zip` and are extracted by
`lib/cua-driver/zip.ts`, whose bounded policy mirrors the tar path's and adds
the checks a zip needs — CRC-32 verification of every member (yauzl validates
sizes but not contents), printable-ASCII member names so a CP437-decoded
control byte cannot slip through, and an extraction plan fixed at inspection
time so the central directory and the local headers cannot disagree.

Runtime execution and the `computer_use` MCP tool belong to later integration
stages and are not enabled by this metadata alone.
