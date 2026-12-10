export type SweetOnboardingChoice = 'jarvis' | 'text' | 'dashboard' | 'skip';

interface SweetOnboardingBridge {
  status?: () => Promise<{ shown: boolean; choice: SweetOnboardingChoice | null }>;
  mark?: (choice: SweetOnboardingChoice) => Promise<unknown>;
}

interface SweetDashboardBridge {
  open?: () => Promise<unknown>;
}

type Bridges = { sweetOnboarding?: SweetOnboardingBridge; sweetWalletDashboard?: SweetDashboardBridge };

// Both bridges exist only in the W3I desktop build (products/w3i/preload-extensions.js).
function bridges(): Bridges {
  if (typeof window === 'undefined') return {};
  return ((window as unknown as { claudeSessions?: Bridges }).claudeSessions) ?? {};
}

export function sweetOnboardingBridge(): SweetOnboardingBridge | undefined {
  return bridges().sweetOnboarding;
}

export async function openSweetWalletDashboard(): Promise<void> {
  await bridges().sweetWalletDashboard?.open?.();
}

export async function fetchSweetSignedIn(signal?: AbortSignal): Promise<boolean> {
  const response = await fetch('/api/appstore/sweet-wallet-dashboard/auth/signed-in', { cache: 'no-store', signal });
  if (!response.ok) return false;
  const body = await response.json().catch(() => null) as { signedIn?: unknown } | null;
  return body?.signedIn === true;
}
