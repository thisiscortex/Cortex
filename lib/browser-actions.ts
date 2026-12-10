
export const CLAUDE_DESKTOP_DOWNLOAD_URL = 'https://claude.com/download';

export async function copyTextToClipboard(text: string) {
  const nativeWriteText = window.claudeSessions?.clipboard?.writeText;
  if (nativeWriteText) {
    try {
      await nativeWriteText(text);
      return;
    } catch {
      // Fall through to browser clipboard APIs.
    }
  }

  let clipboardError: unknown = null;
  if (navigator.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(text);
      return;
    } catch (err) {
      clipboardError = err;
    }
  }

  const textArea = document.createElement('textarea');
  textArea.value = text;
  textArea.setAttribute('readonly', '');
  textArea.style.position = 'fixed';
  textArea.style.left = '-9999px';
  textArea.style.top = '0';
  document.body.appendChild(textArea);
  textArea.focus();
  textArea.select();

  try {
    if (!document.execCommand('copy')) {
      throw clipboardError instanceof Error ? clipboardError : new Error('Could not copy to clipboard');
    }
  } finally {
    document.body.removeChild(textArea);
  }
}

export type ClaudeDesktopAction = {
  actionKind?: string;
  actionUrl?: string;
  actionLabel?: string;
};

export async function openClaudeDesktopAction(action?: ClaudeDesktopAction | string) {
  const actionKind = typeof action === 'string' ? undefined : action?.actionKind;
  if (actionKind === 'open_desktop') {
    const res = await fetch('/api/claude-desktop/open', { method: 'POST' });
    if (res.ok) return;
  }

  const target = typeof action === 'string' ? action : action?.actionUrl || CLAUDE_DESKTOP_DOWNLOAD_URL;
  const nativeOpen = window.claudeSessions?.openExternal;
  if (nativeOpen) {
    try {
      await nativeOpen(target);
      return;
    } catch {
      // Fall back to the browser's normal target=_blank behavior below.
    }
  }
  window.open(target, '_blank', 'noopener,noreferrer');
}

// Returns Cortex to the front once a system-browser flow completes. A no-op
// outside Electron, where a page cannot raise its own window.
export async function focusAppWindow(): Promise<void> {
  await window.claudeSessions?.focusMainWindow?.();
}

export async function openExternalUrl(target: string) {
  const nativeOpen = window.claudeSessions?.openExternal;
  if (nativeOpen) {
    try {
      await nativeOpen(target);
      return;
    } catch {
      // Fall back to the browser's normal target=_blank behavior below.
    }
  }
  window.open(target, '_blank', 'noopener,noreferrer');
}
