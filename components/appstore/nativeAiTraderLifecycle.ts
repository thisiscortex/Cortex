import { AI_TRADER_PRODUCT_ID, type StoreProduct } from '@/lib/appstore';

type Action = 'install' | 'update' | 'repair';
type Context = {
  updateOperation: (id: string, patch: { phase?: string; progress?: number }) => void;
  setStatus: (status: any) => void;
  alive: () => boolean;
  patchInstalled: (product: StoreProduct, value: boolean) => Promise<unknown>;
};
/** Native lifecycle keeps disclosure, shutdown and downloaded package replacement together. */
export async function performNativeAiTraderLifecycle(product: StoreProduct, context: Context, action: Action = 'install') {
  const api = window.claudeSessions?.aiTrader;
  if (product.id !== AI_TRADER_PRODUCT_ID || !api?.install) throw new Error('AI Trader requires the Cortex desktop app.');
  context.updateOperation(product.id, { phase: 'Review AI Trader access and risks in the Cortex dialog', progress: 20 });
  const status = action === 'install' ? await api.install() : await api.lifecycle?.(action);
  if (status?.cancelled) return;
  if (!status?.installed) throw new Error('AI Trader did not finish the native lifecycle operation.');
  if (context.alive()) { context.setStatus(status); context.updateOperation(product.id, { phase: 'Saving App Store status', progress: 80 }); }
  await context.patchInstalled(product, true);
  if (context.alive()) context.updateOperation(product.id, { progress: 100 });
}
