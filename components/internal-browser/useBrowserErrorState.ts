'use client';
import { useCallback, useRef, useState } from 'react';
import { BrowserDiagnosticError } from '@/lib/self-debug/browser-error';
import type { FeatureReference } from '@/lib/self-debug/feature-client';

export function useBrowserErrorState() {
  const sequence = useRef(0);
  const [state, setState] = useState<{ message: string; reference: FeatureReference | null; sequence: number } | null>(null);
  const setError = useCallback((value: string | Error | null) => {
    setState(value === null ? null : { message: value instanceof Error ? value.message : value,
      reference: value instanceof BrowserDiagnosticError ? value.reference : null, sequence: ++sequence.current });
  }, []);
  return { error: state?.message ?? null, diagnosticReference: state?.reference ?? null, errorSequence: state?.sequence ?? 0, setError };
}
