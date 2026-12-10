'use client';

import { useEffect, useState } from 'react';
import FolderAccessNotice from './FolderAccessNotice';
import { useFolderAccess } from './useFolderAccess';

const GRANTED_NOTICE_MS = 8_000;

/**
 * Warns above the composer, before anything is sent, when macOS blocks this app
 * from the open session's folder. Covers sessions created in another app
 * (Cortex/W3I share sessions, not folder grants). The send itself is still
 * checked by the server, so this is advisory only.
 */
export default function FolderAccessBanner({ cwd, enabled = true }: { cwd: string | null | undefined; enabled?: boolean }) {
  const access = useFolderAccess(cwd, enabled);
  const key = cwd || null;
  const [dismissedFor, setDismissedFor] = useState<string | null>(null);
  // After "Check again" succeeds, stay up briefly so the confirmation is seen.
  const [grantedFor, setGrantedFor] = useState<string | null>(null);
  useEffect(() => { setDismissedFor(null); setGrantedFor(null); }, [key]);
  useEffect(() => {
    if (!grantedFor) return undefined;
    const timer = setTimeout(() => setGrantedFor(null), GRANTED_NOTICE_MS);
    return () => clearTimeout(timer);
  }, [grantedFor]);

  const blocked = access.status === 'denied' || access.status === 'pending';
  const justGranted = access.status === 'ok' && grantedFor === key;
  if ((!blocked && !justGranted) || dismissedFor === key) return null;
  return (
    <FolderAccessNotice
      cwd={cwd}
      area={access.area}
      variant="banner"
      checking={access.checking}
      onCheckAgain={async () => {
        const status = await access.recheck(true);
        if (status === 'ok') setGrantedFor(key);
        return status;
      }}
      onDismiss={() => setDismissedFor(key)}
    />
  );
}
