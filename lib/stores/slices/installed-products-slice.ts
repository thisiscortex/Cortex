import type { StateCreator } from 'zustand';

/**
 * App Store install state, keyed by product id. Read from ~20 unrelated
 * call sites across SessionsApp (WhatsApp visibility, Cortex Builder/Openbot
 * workspace gating, Callbot IPC sync, Dopamine Trading gating, App Store row
 * rendering) — real multi-site fan-out, the bar for belonging in a shared
 * store slice rather than a prop. See AGENTS.md's "Component structure and
 * file budgets" section.
 */
export interface InstalledProductsSlice {
  installedProducts: Record<string, boolean>;
  setInstalledProducts: (next: Record<string, boolean>) => void;
}

export const createInstalledProductsSlice: StateCreator<
  InstalledProductsSlice,
  [],
  [],
  InstalledProductsSlice
> = (set) => ({
  installedProducts: {},
  setInstalledProducts: (next) => set({ installedProducts: next }),
});
