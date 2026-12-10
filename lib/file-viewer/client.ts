import { useAppStore } from '@/lib/stores/app-store';
import { openSessionWorkbenchTab } from '@/lib/session-workbench';
import type { FileTargetLocation, FileViewerBridge } from './types';

export function fileViewerBridge(): FileViewerBridge | undefined {
  return (window.claudeSessions as unknown as { fileViewer?: FileViewerBridge } | undefined)?.fileViewer;
}

export function openLocalFile(target: FileTargetLocation, owner?: string): void {
  const state = useAppStore.getState();
  const effectiveOwner = owner || state.fileViewerOwner || undefined;
  if (effectiveOwner) {
    state.setOwnedFileViewerTarget(effectiveOwner, target);
    openSessionWorkbenchTab(effectiveOwner, {
      kind: 'file',
      title: target.path.split(/[\\/]/).pop() || target.path,
      target,
    });
  } else state.setFileViewerTarget(target);
  window.dispatchEvent(new CustomEvent('cortex:file-viewer-focus', { detail: { owner: effectiveOwner || null, target } }));
}

export function showFileContextMenu(
  target: FileTargetLocation,
  point: { x: number; y: number },
  options: { openLabel?: string } = {},
): void {
  useAppStore.getState().setFileViewerContext({ target, ...point, ...options });
}

export async function revealLocalFile(path: string): Promise<void> {
  const bridge = fileViewerBridge();
  if (bridge?.reveal) { await bridge.reveal(path); return; }
  if (!window.claudeSessions?.showItemInFolder) throw new Error('Reveal needs the Cortex desktop app.');
  await window.claudeSessions.showItemInFolder(path);
}

export function readLocalFile(path: string, offset: number, signal: AbortSignal, projectRoot?: string) {
  const bridge = fileViewerBridge();
  if (!bridge) return Promise.reject(new Error('File viewer needs the Cortex desktop app.'));
  return new Promise<Awaited<ReturnType<FileViewerBridge['read']>>>((resolve, reject) => {
    const abort = () => reject(new DOMException('File read cancelled.', 'AbortError'));
    if (signal.aborted) return abort();
    signal.addEventListener('abort', abort, { once: true });
    void bridge.read({ path, offset, maxBytes: 200_000, ...(projectRoot ? { projectRoot } : {}) }).then(
      (value) => { if (!signal.aborted) resolve(value); },
      (error: unknown) => { if (!signal.aborted) reject(error); },
    ).finally(() => signal.removeEventListener('abort', abort));
  });
}
