import type { SweetWalletApp } from './config';

export const SWEET_AUTH_PROVIDERS = {
  google: { label: 'Google', button: 'Continue with Google' },
  apple: { label: 'Apple', button: 'Continue with Apple' },
} as const;

export type SweetAuthProvider = keyof typeof SWEET_AUTH_PROVIDERS;
export const SWEET_AUTH_LAUNCH_REFRESH_MS = 60_000;
export const SWEET_AUTH_SPINNER_TIMEOUT_MS = 120_000;

export interface SweetWalletDashboardAuthStatus {
  app: SweetWalletApp;
  state: 'signed_out' | 'waiting_for_browser' | 'signed_in' | 'cancelled' | 'provider_denied' | 'exchange_error';
  signedIn: boolean;
  message: string | null;
  pendingProvider: SweetAuthProvider | null;
  launchExpiresAt: string | null;
  attemptId: string | null;
  attemptExpiresAt: string | null;
  pendingPhase: 'browser' | 'verifying' | null;
  providers: Record<SweetAuthProvider, { available: boolean; startPath: string | null; reason: string | null }>;
}

export function sweetAuthShouldShowProgress(auth: SweetWalletDashboardAuthStatus | null, returnedAttemptId: string | null): boolean {
  return auth?.state === 'waiting_for_browser'
    && (auth.pendingPhase === 'verifying' || !auth.attemptId || returnedAttemptId !== auth.attemptId);
}

export function sweetAuthPollIsCurrent(expected: SweetWalletDashboardAuthStatus, current: SweetWalletDashboardAuthStatus | null, expectedGeneration = 0, currentGeneration = 0): boolean {
  return expectedGeneration === currentGeneration && expected.attemptId === current?.attemptId && expected.state === current.state && expected.pendingPhase === current.pendingPhase;
}

export function sweetAuthLaunchIsFresh(auth: SweetWalletDashboardAuthStatus, now = Date.now()): boolean {
  return !!auth.launchExpiresAt && Date.parse(auth.launchExpiresAt) > now + SWEET_AUTH_LAUNCH_REFRESH_MS;
}

export function sweetAuthHandoffWasReplaced(current: SweetWalletDashboardAuthStatus, next: SweetWalletDashboardAuthStatus): boolean {
  if (next.state === 'waiting_for_browser') return false;
  const provider = current.pendingProvider || 'google';
  const requestedPath = current.providers[provider].startPath;
  // Before the OS browser reaches /start, polling still sees the same launch.
  // A different ticket means this handoff cannot consume the original anymore.
  return !requestedPath || next.providers[provider].startPath !== requestedPath;
}
