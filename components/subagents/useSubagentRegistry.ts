import { useEffect, useState } from 'react';
import type { SubagentRef } from '@/lib/types';
import { SUBAGENT_SUPPORT, type SubagentProvider } from '@/lib/subagent-support';
import { attentionPollDelay } from '@/lib/poll-attention';

interface RegistryFlight {
  controller: AbortController;
  promise: Promise<SubagentRef[]>;
  users: number;
  abortTimer: ReturnType<typeof setTimeout> | null;
}

const MAX_CACHED_REGISTRIES = 32;
const MAX_CACHED_REGISTRY_CHARS = 512 * 1024;
const MAX_CACHED_REGISTRY_TOTAL_CHARS = 2 * 1024 * 1024;
const registryCache = new Map<string, { agents: SubagentRef[]; chars: number }>();
const registryFlights = new Map<string, RegistryFlight>();
let registryCacheChars = 0;
let registryCacheEpoch = 0;
const registryCachePurgeListeners = new Set<(revalidateMounted: boolean) => void>();

export function clearSubagentRegistryCache(revalidateMounted = false): void {
  registryCacheEpoch += 1;
  registryCache.clear();
  registryCacheChars = 0;
  for (const flight of registryFlights.values()) {
    if (flight.abortTimer) clearTimeout(flight.abortTimer);
    flight.controller.abort();
  }
  registryFlights.clear();
  for (const listener of registryCachePurgeListeners) listener(revalidateMounted);
}

function cacheRegistry(key: string, agents: SubagentRef[], chars: number): void {
  const previous = registryCache.get(key);
  if (previous) registryCacheChars -= previous.chars;
  registryCache.delete(key);
  if (chars > MAX_CACHED_REGISTRY_CHARS) return;
  registryCache.set(key, { agents, chars });
  registryCacheChars += chars;
  while (registryCache.size > MAX_CACHED_REGISTRIES || registryCacheChars > MAX_CACHED_REGISTRY_TOTAL_CHARS) {
    const oldest = registryCache.keys().next().value;
    if (oldest === undefined) break;
    registryCacheChars -= registryCache.get(oldest)!.chars;
    registryCache.delete(oldest);
  }
}

function acquireRegistry(key: string, url: string): { promise: Promise<SubagentRef[]>; release: () => void } {
  let flight = registryFlights.get(key);
  if (!flight) {
    const controller = new AbortController();
    const cacheEpoch = registryCacheEpoch;
    const created: RegistryFlight = {
      controller,
      users: 0,
      abortTimer: null,
      promise: fetch(url, { cache: 'no-store', signal: controller.signal }).then(async (response) => {
        if (!response.ok) throw new Error('Could not read the sub-agent registry.');
        const text = await response.text();
        const data = JSON.parse(text);
        const agents: SubagentRef[] = Array.isArray(data.subagents) ? data.subagents : [];
        if (cacheEpoch === registryCacheEpoch) cacheRegistry(key, agents, text.length);
        return agents;
      }),
    };
    flight = created;
    registryFlights.set(key, created);
    void created.promise.finally(() => {
      if (registryFlights.get(key) === created) registryFlights.delete(key);
    }).catch(() => undefined);
  }
  if (flight.abortTimer) {
    clearTimeout(flight.abortTimer);
    flight.abortTimer = null;
  }
  flight.users += 1;
  let released = false;
  return {
    promise: flight.promise,
    release: () => {
      if (released) return;
      released = true;
      flight!.users -= 1;
      if (flight!.users > 0 || registryFlights.get(key) !== flight) return;
      // Strict Mode cleanup/remount happens in one turn. Delay cancellation so
      // the remount can retain this exact in-flight read instead of starting a
      // duplicate request that the server may already have begun processing.
      flight!.abortTimer = setTimeout(() => {
        if (flight!.users > 0 || registryFlights.get(key) !== flight) return;
        registryFlights.delete(key);
        flight!.controller.abort();
      }, 0);
    },
  };
}

function sameRegistry(current: SubagentRef[], found: SubagentRef[]): boolean {
  return current.length === found.length && current.every((agent, index) => {
    const next = found[index];
    const keys = Object.keys(agent) as Array<keyof SubagentRef>;
    return keys.length === Object.keys(next).length && keys.every((key) => agent[key] === next[key]);
  });
}

export function useSubagentRegistry(
  provider: SubagentProvider | null,
  slug?: string,
  sessionId?: string | null,
  active = false,
  enabled = true,
) {
  const key = provider && slug && sessionId ? `${provider}:${slug}:${sessionId}` : '';
  const [subagents, setSubagents] = useState<SubagentRef[]>(() => registryCache.get(key)?.agents ?? []);
  const [purgeEpoch, setPurgeEpoch] = useState(registryCacheEpoch);
  useEffect(() => {
    const purge = (revalidateMounted: boolean) => {
      setSubagents([]);
      if (revalidateMounted) setPurgeEpoch(registryCacheEpoch);
    };
    registryCachePurgeListeners.add(purge);
    return () => { registryCachePurgeListeners.delete(purge); };
  }, []);
  useEffect(() => {
    if (!provider || !SUBAGENT_SUPPORT[provider].registry || !slug || !sessionId) {
      setSubagents([]);
      return;
    }
    const cached = registryCache.get(key)?.agents;
    if (cached) setSubagents((current) => sameRegistry(current, cached) ? current : cached);
    else setSubagents([]);
    if (!enabled) return;
    let mounted = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let release: (() => void) | null = null;
    const url = `/api/session/${encodeURIComponent(slug)}/${encodeURIComponent(sessionId)}/subagents?provider=${provider}`;
    const load = async () => {
      let hasRunning = false;
      const requestEpoch = registryCacheEpoch;
      release?.();
      const request = acquireRegistry(key, url);
      release = request.release;
      try {
        const found = await request.promise;
        hasRunning = found.some((agent) => agent.status === 'running' || agent.status === 'waiting');
        if (mounted && requestEpoch === registryCacheEpoch) {
          setSubagents((current) => sameRegistry(current, found) ? current : found);
        }
      } catch { /* The parent transcript remains usable if discovery fails. */ }
      finally {
        if (mounted && requestEpoch === registryCacheEpoch && (active || hasRunning)) timer = setTimeout(load, attentionPollDelay(3000));
      }
    };
    void load();
    // Coming back reads at once instead of waiting out a stretched interval.
    const onReturn = () => {
      if (!timer || document.visibilityState !== 'visible') return;
      clearTimeout(timer); timer = undefined; void load();
    };
    window.addEventListener('focus', onReturn);
    document.addEventListener('visibilitychange', onReturn);
    return () => {
      mounted = false; release?.(); if (timer) clearTimeout(timer);
      window.removeEventListener('focus', onReturn);
      document.removeEventListener('visibilitychange', onReturn);
    };
  }, [provider, slug, sessionId, active, enabled, key, purgeEpoch]);
  return subagents;
}
