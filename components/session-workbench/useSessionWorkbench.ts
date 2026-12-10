'use client';

import { useSyncExternalStore } from 'react';
import { getSessionWorkbench, subscribeSessionWorkbench } from '@/lib/session-workbench';

export function useSessionWorkbench(ownerKey: string) {
  return useSyncExternalStore(
    subscribeSessionWorkbench,
    () => getSessionWorkbench(ownerKey),
    () => getSessionWorkbench(ownerKey),
  );
}
