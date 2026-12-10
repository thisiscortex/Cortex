'use client';

import { useEffect, useState } from 'react';
import { KeyboardShortcutsDialog } from './KeyboardShortcutsDialog';

/** Opens the dialog when Help → Keyboard Shortcuts is chosen in the native menu. */
export function KeyboardShortcutsHost() {
  const [request, setRequest] = useState<{ chatHud: boolean } | null>(null);

  useEffect(() => window.claudeSessions?.onShowKeyboardShortcuts?.(setRequest), []);

  if (!request) return null;
  return <KeyboardShortcutsDialog chatHud={request.chatHud} onClose={() => setRequest(null)} />;
}
