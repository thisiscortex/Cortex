import { useEffect } from 'react';

export function useWorkspaceKeyboardShortcuts({
  onToggleSearch,
  onToggleSideChat,
  onNewSession,
  onNewFolder,
  onOpenSettings,
}: {
  onToggleSearch: () => void;
  /** Cmd/Ctrl+Shift+K: session side chat. */
  onToggleSideChat?: () => void;
  onNewSession?: () => void;
  onNewFolder?: () => void;
  onOpenSettings?: () => void;
}) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      // Plain Cmd/Ctrl+F belongs to find-in-session; only Shift+F is global.
      if (e.defaultPrevented) return;
      if ((e.metaKey || e.ctrlKey) && !e.shiftKey && !e.altKey && e.key === ',') {
        if (onOpenSettings && !e.isComposing) { e.preventDefault(); if (!e.repeat) onOpenSettings(); }
        return;
      }
      if ((e.metaKey || e.ctrlKey) && !e.altKey && e.key.toLowerCase() === 'n') {
        const action = e.shiftKey ? onNewFolder : onNewSession;
        if (action && !e.isComposing) { e.preventDefault(); if (!e.repeat) action(); }
        return;
      }
      if ((e.metaKey || e.ctrlKey) && e.shiftKey && !e.altKey && (e.key === 'f' || e.key === 'F')) {
        e.preventDefault();
        onToggleSearch();
        return;
      }
      if (onToggleSideChat && (e.metaKey || e.ctrlKey) && e.shiftKey && !e.altKey && (e.key === 'k' || e.key === 'K')) {
        e.preventDefault();
        onToggleSideChat();
      }
    };
    const unsubscribeSessionAction = window.claudeSessions?.onSessionAction?.(action => {
      if (action === 'new-session') onNewSession?.();
      if (action === 'new-folder') onNewFolder?.();
    });
    const unsubscribeSettings = window.claudeSessions?.onShowSettings?.(() => onOpenSettings?.());
    window.addEventListener('keydown', onKey);
    return () => { window.removeEventListener('keydown', onKey); unsubscribeSessionAction?.(); unsubscribeSettings?.(); };
  }, [onToggleSearch, onToggleSideChat, onNewSession, onNewFolder, onOpenSettings]);
}

export default useWorkspaceKeyboardShortcuts;
