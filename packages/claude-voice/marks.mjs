// Turns typed by the host, never by the person on the call. Both are pure
// strings so browser code can import them without pulling in Node modules.
export const SETUP_MARK = '[Cortex setup, not from the user. Reply with only: Ready.]';
export const HOST_MARK = '[Host instruction, not from the person on the call.]';

export const isHostTurn = (text) => text.startsWith(SETUP_MARK) || text.startsWith(HOST_MARK);
