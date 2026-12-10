import type { StateCreator } from 'zustand';

export type WorkspaceModalId =
  | 'settings'
  | 'mcp'
  | 'local-llm'
  | 'meta-model-api'
  | 'accountant'
  | 'crm-oauth'
  | 'postiz-capture'
  | 'none'
  | string;

export interface WorkspaceLayoutSlice {
  sidebarOpen: boolean;
  sidebarWidth: number;
  terminalOpen: boolean;
  terminalHeight: number;
  browserOpen: boolean;
  browserDockWidth: number;
  changesOpen: boolean;
  activeModal: WorkspaceModalId | null;
  setSidebarOpen: (open: boolean | ((prev: boolean) => boolean)) => void;
  setSidebarWidth: (width: number | ((prev: number) => number)) => void;
  setTerminalOpen: (open: boolean | ((prev: boolean) => boolean)) => void;
  setTerminalHeight: (height: number | ((prev: number) => number)) => void;
  setBrowserOpen: (open: boolean | ((prev: boolean) => boolean)) => void;
  setBrowserDockWidth: (width: number | ((prev: number) => number)) => void;
  setChangesOpen: (open: boolean | ((prev: boolean) => boolean)) => void;
  setActiveModal: (modal: WorkspaceModalId | null) => void;
  toggleSidebar: () => void;
  toggleTerminal: () => void;
  toggleBrowser: () => void;
  toggleChanges: () => void;
}

export const createWorkspaceLayoutSlice: StateCreator<
  WorkspaceLayoutSlice,
  [],
  [],
  WorkspaceLayoutSlice
> = (set) => ({
  sidebarOpen: true,
  sidebarWidth: 260,
  terminalOpen: false,
  terminalHeight: 280,
  browserOpen: false,
  browserDockWidth: 560,
  changesOpen: false,
  activeModal: null,
  setSidebarOpen: (next) =>
    set((state) => ({
      sidebarOpen: typeof next === 'function' ? next(state.sidebarOpen) : next,
    })),
  setSidebarWidth: (next) =>
    set((state) => ({
      sidebarWidth: typeof next === 'function' ? next(state.sidebarWidth) : next,
    })),
  setTerminalOpen: (next) =>
    set((state) => ({
      terminalOpen: typeof next === 'function' ? next(state.terminalOpen) : next,
    })),
  setTerminalHeight: (next) =>
    set((state) => ({
      terminalHeight: typeof next === 'function' ? next(state.terminalHeight) : next,
    })),
  setBrowserOpen: (next) =>
    set((state) => ({
      browserOpen: typeof next === 'function' ? next(state.browserOpen) : next,
    })),
  setBrowserDockWidth: (next) =>
    set((state) => ({
      browserDockWidth: typeof next === 'function' ? next(state.browserDockWidth) : next,
    })),
  setChangesOpen: (next) =>
    set((state) => ({
      changesOpen: typeof next === 'function' ? next(state.changesOpen) : next,
    })),
  setActiveModal: (activeModal) => set({ activeModal }),
  toggleSidebar: () => set((state) => ({ sidebarOpen: !state.sidebarOpen })),
  toggleTerminal: () => set((state) => ({ terminalOpen: !state.terminalOpen })),
  toggleBrowser: () => set((state) => ({ browserOpen: !state.browserOpen })),
  toggleChanges: () => set((state) => ({ changesOpen: !state.changesOpen })),
});
