export type AppStoreCheckoutHandoffOptions = {
  url: string;
  browserWasOpen: boolean;
  navigate: (url: string) => Promise<void>;
  setBrowserOpen: (open: boolean) => void;
  setAppStoreOpen: (open: boolean) => void;
  setCheckoutPending: (pending: boolean) => void;
};

/**
 * Treat invoking `navigate` as the checkout handoff boundary. The Internal
 * Browser owns loading (and any remote-site failure) after that point, so the
 * Store must not wait for the navigation promise before getting out of the
 * user's way. The pending flag intentionally remains set after dispatch—even
 * if the remote page initially fails—so Reload can still complete the purchase
 * flow and reach the receipt listener.
 */
export async function handoffAppStoreCheckout({
  url,
  browserWasOpen,
  navigate,
  setBrowserOpen,
  setAppStoreOpen,
  setCheckoutPending,
}: AppStoreCheckoutHandoffOptions): Promise<void> {
  setCheckoutPending(true);
  setBrowserOpen(true);

  let navigation: Promise<void>;
  try {
    navigation = navigate(url);
  } catch (error) {
    setCheckoutPending(false);
    setBrowserOpen(browserWasOpen);
    throw error;
  }

  // The URL has been dispatched. Reveal the browser and dismiss the Store in
  // the same turn instead of waiting for DNS, redirects, scripts, or the Whop
  // document to finish loading.
  setBrowserOpen(true);
  setAppStoreOpen(false);

  // A rejected load belongs to the visible browser. It must not bring the
  // Store back, hide the browser, or disarm receipt detection: the user can
  // still use Reload and complete the same checkout.
  void navigation.catch(() => {});
}
