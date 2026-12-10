import { CORTEX_PRODUCT_EXTENSIONS } from '@/products/cortex/extensions';
import { W3I_PRODUCT_EXTENSIONS } from '@/products/w3i/extensions';
import { ACTIVE_PRODUCT_ID } from './profile';
import type { ProductExtension, ProductId } from './types';

const byProduct: Readonly<Record<ProductId, readonly ProductExtension[]>> = Object.freeze({
  cortex: CORTEX_PRODUCT_EXTENSIONS,
  w3i: W3I_PRODUCT_EXTENSIONS,
});

export function productExtensions(productId: ProductId = ACTIVE_PRODUCT_ID): readonly ProductExtension[] {
  const extensions = byProduct[productId];
  const ids = new Set<string>();
  for (const extension of extensions) {
    if (extension.productId !== productId) throw new Error(`Extension ${extension.id} does not belong to ${productId}.`);
    if (ids.has(extension.id)) throw new Error(`Duplicate product extension id: ${extension.id}`);
    ids.add(extension.id);
  }
  return extensions;
}
