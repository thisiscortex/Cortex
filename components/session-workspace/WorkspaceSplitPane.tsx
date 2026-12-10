import type { CSSProperties, ReactNode, RefObject } from 'react';
import { useTranslations } from 'next-intl';
import type { BrowserSnapshot } from '../InternalBrowser';
import { SessionWorkbenchDock, useSessionWorkbenchCoordinator } from '../session-workbench';

export interface WorkspaceSplitPaneProps {
  workbenchRef: RefObject<HTMLDivElement | null>;
  workspaceRef: RefObject<HTMLDivElement | null>;
  workbenchOwnerKey: string;
  workbenchCwd?: string;
  terminalOpen: boolean;
  browserOpen: boolean;
  simulatorOpen: boolean;
  simulatorOwner: string;
  browserDockWidth: number;
  onBrowserSnapshotChange: (snapshot: BrowserSnapshot) => void;
  nativeViewOcclusionCount: number;
  startBrowserDockResize: (e: React.PointerEvent<any>) => void;
  resetBrowserDockWidth: () => void;
  onBrowserOpenChange: (open: boolean) => void;
  onTerminalOpenChange: (open: boolean) => void;
  onSimulatorOpenChange: (open: boolean) => void;
  onOpenChanges?: () => void;
  onOpenMoreTools?: () => void;
  children: ReactNode;
}

export function WorkspaceSplitPane({
  workbenchRef,
  workspaceRef,
  workbenchOwnerKey,
  workbenchCwd,
  terminalOpen,
  browserOpen,
  simulatorOpen,
  simulatorOwner,
  browserDockWidth,
  onBrowserSnapshotChange,
  nativeViewOcclusionCount,
  startBrowserDockResize,
  resetBrowserDockWidth,
  onBrowserOpenChange,
  onTerminalOpenChange,
  onSimulatorOpenChange,
  onOpenChanges,
  onOpenMoreTools,
  children,
}: WorkspaceSplitPaneProps) {
  const t = useTranslations('sessionWorkspace');
  const workbenchT = useTranslations('sessionWorkbench');
  const workbench = useSessionWorkbenchCoordinator({
    ownerKey: workbenchOwnerKey,
    browserOpen,
    terminalOpen,
    simulatorOpen,
    mobileEmulatorOwner: simulatorOwner,
    mobileEmulatorTitle: workbenchT('mobileEmulator'),
    onBrowserOpenChange,
    onTerminalOpenChange,
    onSimulatorOpenChange,
  });
  const workbenchOpen = !!workbench.activeTabId;
  const dockOpen = workbenchOpen;

  return (
    <div
      id="workbench"
      ref={workbenchRef}
    >
      <div
        id="workspace"
        ref={workspaceRef}
        className={dockOpen ? 'browser-open' : ''}
        style={dockOpen
          ? ({ '--browser-dock-width': `${browserDockWidth}px` } as CSSProperties)
          : undefined}
      >
        {children}
        {dockOpen && (
          <div
            className="workspace-resizer"
            role="separator"
            aria-orientation="vertical"
            aria-label={t('resizeBrowserSection')}
            title={t('resizeBrowserSection')}
            onPointerDown={startBrowserDockResize}
            onDoubleClick={resetBrowserDockWidth}
          />
        )}
        {dockOpen && (
          <aside id="browser-dock">
            <SessionWorkbenchDock
              ownerKey={workbenchOwnerKey}
              cwd={workbenchCwd}
              mobileEmulatorOwner={simulatorOwner}
              mobileEmulatorAvailable={typeof window !== 'undefined'
                && Boolean(window.claudeSessions?.iosSimulator || window.claudeSessions?.androidEmulator)}
              onBrowserSnapshotChange={onBrowserSnapshotChange}
              onBrowserOpenChange={onBrowserOpenChange}
              onTerminalOpenChange={onTerminalOpenChange}
              onSimulatorOpenChange={onSimulatorOpenChange}
              onOpenChanges={onOpenChanges}
              onOpenMoreTools={onOpenMoreTools}
              obscureNativeView={nativeViewOcclusionCount > 0}
            />
          </aside>
        )}
      </div>
    </div>
  );
}

export default WorkspaceSplitPane;
