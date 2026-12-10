'use client';

// Which kind of product the Builder overlay is working on: a full Cortex
// desktop app (the existing release studio) or a mini app. The choice is a
// per-viewer convenience, so it lives in localStorage and falls back to
// Cortex whenever storage is unavailable or holds an unknown value.

import { useCallback, useEffect, useState } from 'react';

export type BuilderKind = 'cortex' | 'miniapp';

const STORAGE_KEY = 'cortex-builder.kind';

function readStoredKind(): BuilderKind {
  try {
    return window.localStorage.getItem(STORAGE_KEY) === 'miniapp' ? 'miniapp' : 'cortex';
  } catch {
    return 'cortex';
  }
}

export function useBuilderKind(): [BuilderKind, (kind: BuilderKind) => void] {
  // Start on Cortex for the first render (matches the server render), then
  // restore the remembered choice.
  const [kind, setKindState] = useState<BuilderKind>('cortex');

  useEffect(() => {
    setKindState(readStoredKind());
  }, []);

  const setKind = useCallback((next: BuilderKind) => {
    setKindState(next);
    try {
      window.localStorage.setItem(STORAGE_KEY, next);
    } catch {
      // Storage can be blocked; the choice still applies for this session.
    }
  }, []);

  return [kind, setKind];
}
