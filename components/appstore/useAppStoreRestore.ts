'use client';

import { useCallback, useState } from 'react';
import { ACTIVE_PRODUCT_ID } from '@/lib/product/profile';

const WHOP_SOFTWARE_URL = ACTIVE_PRODUCT_ID === 'w3i'
  ? 'https://whop.com/core/app/launch/?redirect=https%3A%2F%2Fsoftware.apps.whop.com%2Fexp_QWDizcyqJtn3pH%2Fapp'
  : 'https://whop.com/core/app/launch/?redirect=https%3A%2F%2Fsoftware.apps.whop.com%2Fexp_UVtS1YqNEhUNTC%2Fapp';

export function useAppStoreRestore({ onOpenBrowser }: { onOpenBrowser: (url: string) => Promise<void> | void }) {
  const [busy, setBusy] = useState(false);

  const begin = useCallback(async () => {
    setBusy(true);
    try {
      await onOpenBrowser(WHOP_SOFTWARE_URL);
    } finally {
      setBusy(false);
    }
  }, [onOpenBrowser]);

  return { busy, begin };
}
