'use client';

import { useCallback, useEffect, useState } from 'react';
import type { RootContent } from 'hast';

interface HighlightResult {
  text: string;
  language?: string;
  prefix: string;
  attempt: number;
  tokens: RootContent[] | null;
  error: string | null;
}

/** Large retained source is tokenized off-thread; stale work is terminated. */
export function useFileHighlight(text: string, language?: string, prefix = '') {
  const [result, setResult] = useState<HighlightResult | null>(null);
  const [attempt, setAttempt] = useState(0);
  const retry = useCallback(() => setAttempt((value) => value + 1), []);
  const enabled = !!language && !/^(text|txt|plaintext)$/i.test(language);
  useEffect(() => {
    if (!enabled || !language) return;
    let worker: Worker | undefined;
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const finish = (tokens: RootContent[] | null, error: string | null) => {
      if (cancelled) return;
      cancelled = true;
      if (timer) clearTimeout(timer);
      worker?.terminate();
      setResult({ text, language, prefix, attempt, tokens, error });
    };
    try {
      worker = new Worker(new URL('./fileHighlight.worker.ts', import.meta.url), { type: 'module' });
      worker.onmessage = (event: MessageEvent<{ tokens?: RootContent[]; error?: string }>) => {
        if (Array.isArray(event.data.tokens)) finish(event.data.tokens, null);
        else finish(null, 'Syntax highlighting failed for this preview.');
      };
      worker.onerror = (event) => {
        event.preventDefault();
        finish(null, 'Syntax highlighting could not start.');
      };
      timer = setTimeout(() => finish(null, 'Syntax highlighting timed out after 3 seconds.'), 3000);
      worker.postMessage({ text, language, prefix });
    } catch {
      finish(null, 'Syntax highlighting could not start.');
    }
    return () => {
      cancelled = true;
      if (timer) clearTimeout(timer);
      worker?.terminate();
    };
  }, [text, language, prefix, attempt, enabled]);
  const current = result?.text === text && result.prefix === prefix && result.language === language && result.attempt === attempt;
  return {
    tokens: enabled && current ? result.tokens : null,
    loading: enabled && !current,
    error: enabled && current ? result.error : null,
    retry,
  };
}
