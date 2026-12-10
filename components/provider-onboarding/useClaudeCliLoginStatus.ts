'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import apiClient from '@/lib/api-client';

/** A failed advisory probe is not evidence that the user signed out. */
export function useClaudeCliLoginStatus(enabled: boolean) {
  const [claudeCliLoginRequired, setClaudeCliLoginRequired] = useState(false);
  const [checkingClaudeCliLogin, setCheckingClaudeCliLogin] = useState(false);
  const generation = useRef(0);
  const request = useRef<AbortController | null>(null);
  const refreshClaudeCliLoginStatus = useCallback(async () => {
    if (!enabled) return;
    const current = ++generation.current;
    request.current?.abort();
    const controller = new AbortController();
    request.current = controller;
    const timeout = window.setTimeout(() => controller.abort(), 12_000);
    setCheckingClaudeCliLogin(true);
    try {
      const response = await apiClient.fetch('/api/claude-cli/status', { signal: controller.signal });
      const data = await response.json().catch(() => null);
      if (current === generation.current && response.ok && !data?.error && typeof data?.loggedIn === 'boolean') {
        setClaudeCliLoginRequired(!data.loggedIn);
      }
    } catch { /* Retain the last known state; real sends perform a fresh check. */ }
    finally {
      window.clearTimeout(timeout);
      if (current === generation.current) { request.current = null; setCheckingClaudeCliLogin(false); }
    }
  }, [enabled]);

  useEffect(() => {
    if (enabled) void refreshClaudeCliLoginStatus();
    else { setCheckingClaudeCliLogin(false); setClaudeCliLoginRequired(false); }
    return () => { generation.current++; request.current?.abort(); };
  }, [enabled, refreshClaudeCliLoginStatus]);

  return { claudeCliLoginRequired, setClaudeCliLoginRequired, checkingClaudeCliLogin, refreshClaudeCliLoginStatus };
}
