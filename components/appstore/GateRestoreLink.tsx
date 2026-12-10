'use client';

import { useProductT } from './useProductT';

/** Compact "Restore purchase" link under one plan of the access gate. */
export default function GateRestoreLink({ onRestore }: { onRestore: () => void }) {
  const t = useProductT();
  return (
    <button type="button" className="cortex-gate-restore" onClick={onRestore}>
      {t('restorePurchase')}
    </button>
  );
}
