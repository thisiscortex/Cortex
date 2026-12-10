import { readAppInstallState } from '../appstore/state';
import { GMAIL_AUTO_REPLY_APP_ID } from './app-id';

export { GMAIL_AUTO_REPLY_APP_ID };

/**
 * Gmail Auto-Reply ships as its own App Store add-on
 * (`thisiscortex/cortex-app-gmail-auto-reply`). The worker and the Gmail token
 * stay in Cortex — the Google credential never leaves the host since App API
 * 1.14 — while the add-on is what makes the feature visible (the row in the
 * sidebar Auto-reply card) and contributes the MCP that controls it through
 * the host bridge (`gmailAutoReply.*`, permission `gmail:auto-reply`).
 */
export function gmailAutoReplyAppInstalled(): boolean {
  return readAppInstallState(GMAIL_AUTO_REPLY_APP_ID).status === 'installed';
}
