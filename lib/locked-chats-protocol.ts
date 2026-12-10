/** Header the renderer uses to hand the ChatGPT account PIN to Cortex's own
 *  conversation route for a chat the user opened from Locked chats. It is only
 *  ever sent same-origin, never logged, and never put in a URL. */
export const LOCKED_CHATS_PIN_HEADER = 'x-cortex-locked-chats-pin';
