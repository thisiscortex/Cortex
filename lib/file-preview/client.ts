import { useAppStore } from '@/lib/stores/app-store';
import { ipcErrorMessage } from '@/lib/ipc-error-message';

/**
 * Ask the host to open a document preview window.
 *
 * Lives here rather than in `components/format.tsx` so that file stays a root
 * primitive: it renders a button, and the button calls one function. Failure
 * lands in the shared store instead of a thrown promise, because the click
 * happens inside transcript rendering where there is nobody to catch it — and
 * `components/file-preview/FilePreviewErrorBar.tsx` is what puts it on screen.
 * A click that does nothing at all is the worst outcome here: the commonest
 * failure is a file that has since been moved or deleted, and the transcript
 * still shows its path as though it were live.
 */

function readableMessage(error: unknown): string {
  return ipcErrorMessage(error, 'That document could not be previewed.');
}

export function openFilePreview(path: string): void {
  const bridge = window.claudeSessions?.appstore?.openFilePreview;
  const name = path.split(/[\\/]/).pop() || path;
  if (!bridge) {
    useAppStore.getState().setFilePreviewError('Document previews need the Cortex desktop app.');
    return;
  }
  useAppStore.getState().setFilePreviewError(null);
  void Promise.resolve(bridge(path)).catch((error: unknown) => {
    // The filename, because a transcript can hold several paths and the message
    // has to say which one failed.
    useAppStore.getState().setFilePreviewError(`${name} — ${readableMessage(error)}`);
  });
}

/**
 * The same, for the core HTML preview chip.
 *
 * It lives here rather than in `components/format.tsx` for one reason: it used
 * to be a bare fire-and-forget IPC call, so a `.html` file that had since been
 * moved or deleted made the chip do nothing at all — the identical silent
 * failure, one line away from the one above. Both chips now report through the
 * same notice.
 */
export function openHtmlPreview(path: string): void {
  const bridge = window.claudeSessions?.openHtmlPreview;
  const name = path.split(/[\\/]/).pop() || path;
  if (!bridge) {
    useAppStore.getState().setFilePreviewError('HTML previews need the Cortex desktop app.');
    return;
  }
  useAppStore.getState().setFilePreviewError(null);
  void Promise.resolve(bridge(path)).catch((error: unknown) => {
    useAppStore.getState().setFilePreviewError(`${name} — ${readableMessage(error)}`);
  });
}

/** Open the isolated HTML preview and attach Chromium DevTools to that window. */
export function debugHtmlPreview(path: string): void {
  const bridge = window.claudeSessions?.debugHtmlPreview;
  const name = path.split(/[\\/]/).pop() || path;
  if (!bridge) {
    useAppStore.getState().setFilePreviewError('HTML debugging needs the Cortex desktop app.');
    return;
  }
  useAppStore.getState().setFilePreviewError(null);
  void Promise.resolve(bridge(path)).catch((error: unknown) => {
    useAppStore.getState().setFilePreviewError(`${name} — ${readableMessage(error)}`);
  });
}
