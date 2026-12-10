'use client';

// The release set-up choices (release size, macOS architectures, DMG, Windows
// or — on a Windows PC — macOS on GitHub Actions, signing, a mini app's App Store package), remembered per target in this browser's storage so the next
// release starts from the last one's choices. A per-viewer convenience only:
// every choice is still checked by the safety check, and storage that is
// blocked or empty just means the defaults.

import { useCallback, useEffect, useState } from 'react';
import type { BuilderMacArch } from './types';

export type ReleaseBump = 'patch' | 'minor' | 'major';

interface StoredSetup {
  bump?: ReleaseBump;
  buildDmg?: boolean;
  buildWindows?: boolean;
  buildMacos?: boolean;
  signed?: boolean;
  storePackage?: boolean;
  macArch?: BuilderMacArch;
}

const MAC_ARCHES: BuilderMacArch[] = ['both', 'arm64', 'x64'];

const KEY_PREFIX = 'cortex-builder.release-setup.';
const BUMPS: ReleaseBump[] = ['patch', 'minor', 'major'];

function read(targetId: string): StoredSetup {
  try {
    const raw = window.localStorage.getItem(KEY_PREFIX + targetId);
    const value = raw ? JSON.parse(raw) as StoredSetup : {};
    return {
      bump: BUMPS.includes(value.bump as ReleaseBump) ? value.bump : undefined,
      buildDmg: typeof value.buildDmg === 'boolean' ? value.buildDmg : undefined,
      buildWindows: typeof value.buildWindows === 'boolean' ? value.buildWindows : undefined,
      buildMacos: typeof value.buildMacos === 'boolean' ? value.buildMacos : undefined,
      signed: typeof value.signed === 'boolean' ? value.signed : undefined,
      storePackage: typeof value.storePackage === 'boolean' ? value.storePackage : undefined,
      macArch: MAC_ARCHES.includes(value.macArch as BuilderMacArch) ? value.macArch : undefined,
    };
  } catch {
    return {};
  }
}

function write(targetId: string, patch: StoredSetup): void {
  try {
    window.localStorage.setItem(KEY_PREFIX + targetId, JSON.stringify({ ...read(targetId), ...patch }));
  } catch {
    /* storage blocked: the choice lasts for this session only */
  }
}

export function useReleaseSetup(targetId: string | null) {
  const [bump, setBumpState] = useState<ReleaseBump>('patch');
  const [buildDmg, setBuildDmgState] = useState(false);
  const [buildWindows, setBuildWindowsState] = useState(false);
  const [buildMacos, setBuildMacosState] = useState(false);
  const [macArch, setMacArchState] = useState<BuilderMacArch>('both');
  const [signed, setSignedState] = useState(false);
  const [storePackage, setStorePackageState] = useState(false);
  /** The signing choice the user made last time; null when never made. */
  const [storedSigned, setStoredSigned] = useState<boolean | null>(null);

  // Load each target's own choices when it becomes active.
  useEffect(() => {
    if (!targetId) return;
    const stored = read(targetId);
    setBumpState(stored.bump ?? 'patch');
    setBuildDmgState(stored.buildDmg ?? false);
    setBuildWindowsState(stored.buildWindows ?? false);
    setBuildMacosState(stored.buildMacos ?? false);
    setMacArchState(stored.macArch ?? 'both');
    setStorePackageState(stored.storePackage ?? false);
    setSignedState(false);
    setStoredSigned(stored.signed ?? null);
  }, [targetId]);

  const setBump = useCallback((value: ReleaseBump) => {
    setBumpState(value);
    if (targetId) write(targetId, { bump: value });
  }, [targetId]);
  const setBuildDmg = useCallback((value: boolean) => {
    setBuildDmgState(value);
    if (targetId) write(targetId, { buildDmg: value });
  }, [targetId]);
  const setBuildWindows = useCallback((value: boolean) => {
    setBuildWindowsState(value);
    if (targetId) write(targetId, { buildWindows: value });
  }, [targetId]);
  const setBuildMacos = useCallback((value: boolean) => {
    setBuildMacosState(value);
    if (targetId) write(targetId, { buildMacos: value });
  }, [targetId]);
  const setMacArch = useCallback((value: BuilderMacArch) => {
    setMacArchState(value);
    if (targetId) write(targetId, { macArch: value });
  }, [targetId]);
  const setStorePackage = useCallback((value: boolean) => {
    setStorePackageState(value);
    if (targetId) write(targetId, { storePackage: value });
  }, [targetId]);
  /** A user's choice: remembered. */
  const chooseSigned = useCallback((value: boolean) => {
    setSignedState(value);
    setStoredSigned(value);
    if (targetId) write(targetId, { signed: value });
  }, [targetId]);

  return {
    bump, setBump,
    buildDmg, setBuildDmg,
    buildWindows, setBuildWindows,
    buildMacos, setBuildMacos,
    macArch, setMacArch,
    signed, chooseSigned,
    storePackage, setStorePackage,
    /** Signing readiness changed (not a user choice): not remembered. */
    setSignedAutomatically: setSignedState,
    storedSigned,
  };
}
