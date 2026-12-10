import type { StateCreator } from 'zustand';
import { markRevealActivity, type MessageRevealRequest } from '../../message-reveal';

/**
 * A pending "scroll this conversation to that message" request. Global Search
 * sets it as it opens a conversation; whichever transcript view owns that
 * conversation (workspace chat or web side chat) consumes it once the message
 * is loaded. Two unrelated consumers and one producer, hence a slice.
 */
export interface MessageRevealSlice {
  messageReveal: MessageRevealRequest | null;
  requestMessageReveal: (request: Omit<MessageRevealRequest, 'nonce'>) => void;
  clearMessageReveal: (nonce: number) => void;
}

let nextNonce = 0;
/** A request for a conversation that never opens must not fire on a much later visit. */
const REQUEST_TTL_MS = 30_000;

export const createMessageRevealSlice: StateCreator<
  MessageRevealSlice,
  [],
  [],
  MessageRevealSlice
> = (set, get) => ({
  messageReveal: null,
  requestMessageReveal: (request) => {
    nextNonce += 1;
    const nonce = nextNonce;
    markRevealActivity();
    set({ messageReveal: { ...request, nonce } });
    setTimeout(() => get().clearMessageReveal(nonce), REQUEST_TTL_MS);
  },
  // Only the request that finished may clear itself; a newer one stays.
  clearMessageReveal: (nonce) => set((state) => (
    state.messageReveal?.nonce === nonce ? { messageReveal: null } : state
  )),
});
