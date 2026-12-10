import { sweetWalletDashboardAuthStatus } from '@/lib/sweet-wallet-dashboard/auth';
import { SweetDashboardError } from '@/lib/sweet-wallet-dashboard/client';
import { openSweetWalletDashboardSignIn } from '@/lib/sweet-wallet-dashboard/electron-bridge';

type JsonObject = Record<string, unknown>;

/**
 * `sweet_dashboard_sign_in`: the agent's equivalent of pressing a sign-in
 * button in the dashboard. It never sees or handles credentials — Google
 * sign-in still finishes in the user's system browser through Sweet's relay.
 */
export async function startSweetSignInFromMcp(args: JsonObject, origin: string): Promise<JsonObject> {
  const provider = args.provider === 'google' || args.provider === 'apple' ? args.provider : null;
  if (!provider) throw new SweetDashboardError('SWEET_SIGN_IN_PROVIDER', 'provider must be "google" or "apple".', 400);
  const status = sweetWalletDashboardAuthStatus(origin);
  if (status.signedIn) return { started: false, signedIn: true, app: status.app };
  if (provider === 'apple') {
    return { started: false, provider, available: false, reason: status.providers.apple.reason, alternative: 'google' };
  }
  if (status.state === 'waiting_for_browser') {
    return { started: false, provider, waitingForBrowser: true, message: 'A Google sign-in is already open in the system browser; finish it there.' };
  }
  const startPath = status.providers.google.startPath;
  if (!status.providers.google.available || !startPath) {
    return { started: false, provider, available: false, reason: status.providers.google.reason || 'Google sign-in is not available right now.' };
  }
  await openSweetWalletDashboardSignIn(startPath);
  return {
    started: true,
    provider,
    message: 'Opened Google sign-in in the system browser and brought the dashboard to the front. The user finishes signing in there.',
  };
}
