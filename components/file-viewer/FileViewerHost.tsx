'use client';

import { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { useAppStore } from '@/lib/stores/app-store';
import { FileViewerPanel } from './FileViewerPanel';
import { FileViewerMenu } from './FileViewerMenu';
import { FilePreviewSupport } from './FilePreviewSupport';
import { fileViewerBridge } from '@/lib/file-viewer/client';
import { closeSessionWorkbenchTab, getSessionWorkbench } from '@/lib/session-workbench';

export function FileViewerHost({ previewParity = false }: { previewParity?: boolean }) {
  const target = useAppStore((state) => state.fileViewerTarget);
  const owner = useAppStore((state) => state.fileViewerOwner);
  const close = useAppStore((state) => state.setFileViewerTarget);
  const [mounted, setMounted] = useState(false);
  useEffect(() => setMounted(true), []);
  useEffect(() => {
    if (!target) return;
    return fileViewerBridge()?.onEscape?.(() => {
      // Top-frame keydown already owns ordinary controls and menus. Native
      // delivery is only needed while Chromium's PDF child owns keyboard focus.
      const focused = document.activeElement;
      if (focused?.tagName !== 'IFRAME' || !focused.closest('[data-file-viewer]')) return;
      if (owner) {
        const workspace = getSessionWorkbench(owner);
        const active = workspace.tabs.find((tab) => tab.id === workspace.activeTabId);
        if (active?.kind === 'file') closeSessionWorkbenchTab(owner, active.id);
      } else close(null);
    });
  }, [!!target, close, owner]);
  return <>
    {previewParity && <FilePreviewSupport />}
    {mounted && createPortal(<>
      {target && !owner && <FileViewerPanel target={target} onClose={() => close(null)} />}
      <FileViewerMenu />
    </>, document.body)}
  </>;
}
