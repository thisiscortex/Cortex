import type { StateCreator } from 'zustand';
import type { FilePreviewHandler } from '@/lib/file-preview/types';

/**
 * Which document extensions an installed app can display.
 *
 * **Stated honestly: this is not the usual three-call-site fan-out** that
 * AGENTS.md sets as the bar for a shared slice. It belongs here for a different,
 * specific reason: `formatText` in `components/format.tsx` is a module-level
 * pure function. It cannot call a hook, and it needs a synchronously readable
 * snapshot of this set while building nodes. `useAppStore.getState()` is that
 * snapshot — and reaching for it is strictly better than inventing a second
 * module-level global beside the store we already have.
 *
 * The corollary is the subtle part: `getState()` does not subscribe. A
 * transcript rendered before the handler fetch lands would never grow chips on
 * its own. Every component that calls `formatText` therefore also holds a
 * one-line `useAppStore((s) => s.filePreviewExtensions)` subscription, whose
 * stable identity re-renders it exactly when the set changes.
 */
export interface FilePreviewSlice {
  /** Lowercase, dot-prefixed. Identity is stable until the handlers change. */
  filePreviewExtensions: ReadonlySet<string>;
  filePreviewHandlers: FilePreviewHandler[];
  /** The last open failure, for the caller to surface. Null once cleared. */
  filePreviewError: string | null;
  setFilePreviewHandlers: (handlers: FilePreviewHandler[]) => void;
  setFilePreviewError: (message: string | null) => void;
}

const EMPTY: ReadonlySet<string> = new Set();

export const createFilePreviewSlice: StateCreator<
  FilePreviewSlice,
  [],
  [],
  FilePreviewSlice
> = (set) => ({
  filePreviewExtensions: EMPTY,
  filePreviewHandlers: [],
  filePreviewError: null,
  setFilePreviewHandlers: (handlers) => set({
    filePreviewHandlers: handlers,
    filePreviewExtensions: new Set(
      handlers.flatMap((handler) => handler.extensions.map((extension) => extension.toLowerCase())),
    ),
  }),
  setFilePreviewError: (message) => set({ filePreviewError: message }),
});
