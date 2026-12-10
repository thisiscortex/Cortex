# Runtime warnings

Runtime warnings cover low disk space, offline network and macOS protected-folder
access. They have separate classifiers and UI:

- disk warning never blocks sending; ENOSPC gets a focused message;
- network-unavailable never offers AI repair and excludes auth/cancel routing;
- folder access is per application/profile, checked fresh and never cached.

Owners: `lib/disk-space/`, `lib/network/`, `lib/folder-access/`, matching APIs/
components and Electron settings bridges.

The low-disk banner can open Cortex's in-app Settings → Storage directly; it
does not reveal a filesystem path or require manual OS storage navigation.

Verify: disk/network/folder verifiers, typecheck, dev overrides/events in both
themes and real protected-folder permission behavior on macOS.
