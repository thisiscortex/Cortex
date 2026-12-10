import type { StateCreator } from 'zustand';

/**
 * Unsent composer text, kept per conversation so that switching session or
 * provider does not lose it. In memory only: a draft never reaches disk, which
 * also keeps the text of an encrypted chat out of the state root. Only
 * non-empty text is held. Read through `getState()`: the composer owns the live
 * value, so nothing should re-render on a keystroke.
 */
export interface ComposerDraftSlice {
  composerDrafts: Record<string, string>;
  setComposerDraft: (key: string, text: string) => void;
  /** A draft/pending conversation became its canonical session: same text, new key. */
  moveComposerDraft: (from: string, to: string) => void;
  clearComposerDrafts: (matches: (key: string) => boolean) => void;
}

/**
 * Every new agent chat gets a timestamped key (`draft:<provider>:<source>:<ms>`)
 * and every web chat `draft:<source>:<ms>`, so returning to "the new chat" is a
 * new key each time. Those drafts share one slot per provider and source. Any
 * other key, including an isolated draft such as a fork, keeps its own text.
 */
export function composerDraftKey(conversationKey: string): string {
  return /^draft:.+:\d+$/.test(conversationKey)
    ? conversationKey.slice(0, conversationKey.lastIndexOf(':'))
    : conversationKey;
}

export const createComposerDraftSlice: StateCreator<
  ComposerDraftSlice,
  [],
  [],
  ComposerDraftSlice
> = (set) => ({
  composerDrafts: {},
  setComposerDraft: (key, text) => set((state) => {
    if ((state.composerDrafts[key] ?? '') === text) return state;
    const composerDrafts = { ...state.composerDrafts };
    if (text) composerDrafts[key] = text;
    else delete composerDrafts[key];
    return { composerDrafts };
  }),
  moveComposerDraft: (from, to) => set((state) => {
    const text = state.composerDrafts[from];
    if (from === to || !text) return state;
    const composerDrafts = { ...state.composerDrafts, [to]: text };
    delete composerDrafts[from];
    return { composerDrafts };
  }),
  clearComposerDrafts: (matches) => set((state) => {
    const kept = Object.entries(state.composerDrafts).filter(([key]) => !matches(key));
    return kept.length === Object.keys(state.composerDrafts).length
      ? state
      : { composerDrafts: Object.fromEntries(kept) };
  }),
});
