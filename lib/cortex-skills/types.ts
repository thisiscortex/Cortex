export type CortexCapabilitySurface = 'cortex' | 'builder';

export interface CortexCapabilityContext {
  /** Muse receives only management tools, not the full Cortex capability bundle. */
  mcpManagementOnly?: boolean;
  origin: string;
  surface: CortexCapabilitySurface;
  /** Provider conversation identity used to bind first-party browser authority. */
  sessionId?: string;
  /** Exact renderer workbench owner used by Browser pages for this turn. */
  browserWorkspaceOwner?: string;
  /** Trusted route-derived turn identity for mandatory host approvals. */
  approvalTurnId?: string;
  /** Session lease (lib/codex-session-leases): routes questions by the calling
   * thread/turn in Codex's MCP `_meta`, or by the lease's running turn on Claude,
   * instead of a turn id fixed at spawn. */
  questionLease?: string;
  /** Session lease scoped to the cortex MCP: its child resolves each call's
   * turn through the host instead of a turn id fixed at spawn. */
  codexLease?: string;
  /** Canonical workspace root used to constrain approved file uploads. */
  workspaceRoot?: string;
  /** Browser owner chosen in per-session settings. */
  chromeDevToolsTarget?: import('@/lib/chrome-devtools-target').ChromeDevToolsTarget;
  /** Turn-scoped authority for the exact CoreSimulator device the user attached
   * to this local session. Absent for drafts, web/voice surfaces and unattached sessions. */
  iosSimulator?: import('@/lib/ios-simulator/capability').IosSimulatorTurnCapability | null;
  /** Turn-scoped authority for one attached Android AVD on macOS/Windows x64. */
  androidEmulator?: import('@/lib/android-emulator/capability').AndroidEmulatorTurnCapability | null;
  /** Opaque realtime call handle. Present only for the durable executor that
   * owns an active realtime voice turn, never for ordinary typed turns. */
  voiceSessionId?: string;
  /** Present only for a delegated subagent: its Cortex MCP exposes the read allowlist
   * (plus delegation while `canDelegate`) and no browser, device or app tools. */
  subagent?: { level: number; canDelegate: boolean };
}
