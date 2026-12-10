'use client';

import { useState } from 'react';
import { KeyRound } from 'lucide-react';
import LicenseKeyForm from './LicenseKeyForm';
import type { ActivatedPass } from './passActivated';
import { useProductT } from './useProductT';
import styles from './license-key-form.module.css';

/** "Already have a license key?" under the plans: a quiet link that opens one input. */
export default function GateLicenseEntry({ onActivated }: { onActivated: (pass: ActivatedPass) => void }) {
  const t = useProductT();
  const [open, setOpen] = useState(false);
  return (
    <div className="cortex-gate-license">
      {open ? (
        <div className="cortex-gate-license-form">
          <LicenseKeyForm autoFocus onActivated={onActivated} />
        </div>
      ) : (
        <button type="button" className={`cortex-gate-restore ${styles.toggle}`} onClick={() => setOpen(true)}>
          <KeyRound size={12} aria-hidden="true" /> {t('licenseEntryToggle')}
        </button>
      )}
    </div>
  );
}
