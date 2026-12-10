/** Fired after a provider CLI signs out, so send gates and pickers re-check sign-in. */
export const PROVIDER_SIGNED_OUT_EVENT = 'cortex:provider-signed-out';

/** Asks the main window to switch to a provider and show its sign-in, e.g. after
 *  the user picked a signed-out provider for WhatsApp auto-reply. */
export const OPEN_PROVIDER_SIGN_IN_EVENT = 'cortex:open-provider-sign-in';
