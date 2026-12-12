'use client';

import { useEffect, useSyncExternalStore } from 'react';
import { parseTagBundle, setTagAliases } from '@/lib/chatgpt-markup/tag-aliases';

let version = 0;
let requested = false;
const listeners = new Set<() => void>();
const snapshot = () => version;
const serverSnapshot = () => 0;
const noopSubscribe = () => () => {};

async function loadAtStartup() {
  if (requested) return;
  requested = true;
  try {
    const response = await fetch('/api/chatgpt-markdown-bundle', { cache: 'no-store' });
    if (!response.ok) return;
    const bundle = parseTagBundle(await response.json());
    if (bundle.version <= version) return;
    setTagAliases(bundle.aliases);
    version = bundle.version;
    listeners.forEach(listener => listener());
  } catch { /* Keep the renderer on its last verified version. */ }
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

export function ChatGptTagBundleStartup() {
  useEffect(() => { void loadAtStartup(); }, []);
  return null;
}

export function useChatGptTagBundle(enabled: boolean) {
  const activeVersion = useSyncExternalStore(enabled ? subscribe : noopSubscribe, snapshot, serverSnapshot);
  return enabled ? activeVersion : 0;
}
