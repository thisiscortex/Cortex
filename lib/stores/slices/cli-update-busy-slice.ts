import type { StateCreator } from 'zustand';

/**
 * Which provider CLIs are being replaced right now — by an About update job or
 * by the platform installer during an app self-update.
 *
 * Cached here rather than fetched per consumer: every open conversation's
 * composer needs the same answer, and a session start route already rejects a
 * turn on a busy provider. One cached value keeps that fan-out to a single
 * read. See `components/updater/cliUpdateBusyCache.ts` for who refreshes it.
 */
export interface CliUpdateBusySlice {
  /** CLI provider ids ('claude', 'codex', 'antigravity', 'grok', 'kimi'). */
  cliUpdateBusy: string[];
  setCliUpdateBusy: (next: string[]) => void;
}

export const createCliUpdateBusySlice: StateCreator<
  CliUpdateBusySlice,
  [],
  [],
  CliUpdateBusySlice
> = (set) => ({
  cliUpdateBusy: [],
  // Replacing the array on every refresh would re-render every composer even
  // when nothing changed, so keep the identity stable while the set is equal.
  setCliUpdateBusy: (next) => set((state) => (
    state.cliUpdateBusy.length === next.length
      && next.every((provider) => state.cliUpdateBusy.includes(provider))
      ? state
      : { cliUpdateBusy: next }
  )),
});
