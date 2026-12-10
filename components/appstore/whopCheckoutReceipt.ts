// The receipt id a Whop checkout ends on, shared by every place that runs a checkout in the Cortex browser.

export function whopReceiptIdFromCheckoutSuccessUrl(rawUrl: unknown): string | null {
  if (typeof rawUrl !== 'string' || !rawUrl) return null;
  try {
    const url = new URL(rawUrl);
    const hostname = url.hostname.toLowerCase();
    if (url.protocol !== 'https:') return null;
    const isWhopSuccess = (hostname === 'whop.com' || hostname === 'www.whop.com')
      && url.pathname.toLowerCase().startsWith('/joined/')
      && (
        url.searchParams.get('checkout_status')?.toLowerCase() === 'success'
        || url.searchParams.get('status')?.toLowerCase() === 'success'
      );
    const isCortexCallback = (hostname === 'thisiscortex.com' || hostname === 'www.thisiscortex.com')
      && url.pathname.toLowerCase() === '/appstore/checkout-complete';
    if (!isWhopSuccess && !isCortexCallback) return null;
    const receiptId = [
      'receipt_id',
      'receiptId',
      'receiptid',
      'payment_id',
      'paymentId',
    ].map((key) => url.searchParams.get(key)?.trim()).find(Boolean) || '';
    return /^[A-Za-z0-9][A-Za-z0-9_-]{2,199}$/.test(receiptId) ? receiptId : null;
  } catch {
    return null;
  }
}
