'use client';

import { Search } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { usePlatformShortcut } from '../../usePlatformShortcut';

/** Session header button that opens find-in-session; the tooltip names the OS shortcut. */
export function SessionFindButton({ open, onClick }: { open: boolean; onClick: () => void }) {
  const t = useTranslations('chat');
  const label = t('findInSessionShortcut', { shortcut: usePlatformShortcut('f') });
  return (
    <button
      type="button"
      className={`browser-quick-btn${open ? ' active' : ''}`}
      onClick={onClick}
      aria-label={label}
      aria-pressed={open}
      title={label}
    >
      <Search className="quick-icon" size={17} strokeWidth={2.3} aria-hidden="true" />
    </button>
  );
}
