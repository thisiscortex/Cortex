export type DesktopDecision = 'deny' | 'allow' | 'allow_always';
export type DesktopAction = DesktopDecision | 'stop';
export interface DesktopNativeSnapshot {
  status: string;
  sessionId?: string;
  appVersion?: string;
  ownerKey?: string;
  signature?: string;
  phase?: 'running' | 'waiting_approval' | 'idle' | 'unknown';
  canStop?: boolean;
  capabilities?: { canStop: boolean };
  permission?: { title: string; body: string; complete?: boolean } | null;
}
export interface DesktopRuntime {
  owner: 'claude-desktop';
  connected: boolean;
  status: string;
  phase: 'running' | 'waiting_approval' | 'stopping' | 'idle' | 'unknown';
  canStop: boolean;
  permission: {
    title: string; body: string; decisions: DesktopDecision[]; requestId: string;
    /** `hook` permissions are answerable; `native` ones are a read-only view of Desktop's own dialog. */
    source?: 'hook' | 'native'; kind?: 'command' | 'tool'; toolName?: string; target?: string; command?: string; reason?: string;
  } | null;
  revision: string;
  controlId: string | null;
}
