type PermissionFlowBridge = { ensure: () => Promise<boolean> };

/**
 * Jarvis voice is starting: on the macOS desktop app, show the permission popup
 * if Accessibility or Screen Recording is still missing. Never blocks the call.
 */
export function promptForComputerPermissions(): void {
  const bridge = (window as unknown as { claudeSessions?: { permissionFlow?: PermissionFlowBridge } })
    .claudeSessions?.permissionFlow;
  void bridge?.ensure().catch(() => { });
}
