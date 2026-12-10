import type { StateCreator } from 'zustand';
import type { FileTargetLocation, FileViewerContext } from '@/lib/file-viewer/types';

/** Ephemeral and renderer-local. File contents never enter the shared store. */
export interface FileViewerSlice {
  fileViewerTarget: FileTargetLocation | null;
  fileViewerContext: FileViewerContext | null;
  /** Active conversation owner; null preserves popup/legacy global behavior. */
  fileViewerOwner: string | null;
  fileViewerTargetsByOwner: Record<string, FileTargetLocation>;
  setFileViewerTarget: (target: FileTargetLocation | null) => void;
  setOwnedFileViewerTarget: (owner: string, target: FileTargetLocation | null) => void;
  setFileViewerOwner: (owner: string | null) => void;
  adoptFileViewerOwner: (fromOwner: string, toOwner: string) => void;
  clearFileViewerOwner: (owner: string) => void;
  setFileViewerContext: (context: FileViewerContext | null) => void;
}

export const createFileViewerSlice: StateCreator<FileViewerSlice, [], [], FileViewerSlice> = (set) => ({
  fileViewerTarget: null,
  fileViewerContext: null,
  fileViewerOwner: null,
  fileViewerTargetsByOwner: {},
  setFileViewerTarget: (target) => set((state) => {
    const current = state.fileViewerTarget;
    if (current?.path === target?.path && current?.line === target?.line && current?.column === target?.column
      && current?.preferredView === target?.preferredView) return state;
    if (!state.fileViewerOwner) return { fileViewerTarget: target, fileViewerContext: null };
    const next = { ...state.fileViewerTargetsByOwner };
    if (target) next[state.fileViewerOwner] = target;
    else delete next[state.fileViewerOwner];
    return { fileViewerTarget: target, fileViewerContext: null, fileViewerTargetsByOwner: next };
  }),
  setOwnedFileViewerTarget: (owner, target) => set((state) => {
    const key = normalizedOwner(owner);
    if (!key) return state;
    const next = { ...state.fileViewerTargetsByOwner };
    if (target) next[key] = target;
    else delete next[key];
    return {
      fileViewerTargetsByOwner: next,
      ...(state.fileViewerOwner === key ? { fileViewerTarget: target, fileViewerContext: null } : {}),
    };
  }),
  setFileViewerOwner: (owner) => set((state) => {
    const key = normalizedOwner(owner);
    return {
      fileViewerOwner: key,
      fileViewerTarget: key ? state.fileViewerTargetsByOwner[key] ?? null : null,
      fileViewerContext: null,
    };
  }),
  adoptFileViewerOwner: (fromOwner, toOwner) => set((state) => {
    const from = normalizedOwner(fromOwner);
    const to = normalizedOwner(toOwner);
    if (!from || !to || from === to || !state.fileViewerTargetsByOwner[from]) return state;
    const next = { ...state.fileViewerTargetsByOwner, [to]: state.fileViewerTargetsByOwner[from] };
    delete next[from];
    const active = state.fileViewerOwner === from ? to : state.fileViewerOwner;
    return {
      fileViewerTargetsByOwner: next,
      fileViewerOwner: active,
      ...(active === to ? { fileViewerTarget: next[to] } : {}),
    };
  }),
  clearFileViewerOwner: (owner) => set((state) => {
    const key = normalizedOwner(owner);
    if (!key || !state.fileViewerTargetsByOwner[key]) return state;
    const next = { ...state.fileViewerTargetsByOwner };
    delete next[key];
    return {
      fileViewerTargetsByOwner: next,
      ...(state.fileViewerOwner === key ? { fileViewerTarget: null, fileViewerContext: null } : {}),
    };
  }),
  setFileViewerContext: (context) => set({ fileViewerContext: context }),
});

function normalizedOwner(value: string | null | undefined): string | null {
  if (typeof value !== 'string') return null;
  const owner = value.trim();
  return owner && owner.length <= 1024 && !/[\0\r\n]/.test(owner) ? owner : null;
}
