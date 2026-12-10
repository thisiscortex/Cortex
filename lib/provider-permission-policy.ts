import type { EngineKind, PermissionMode } from './engines/types';

export interface ProviderPermissionPolicy {
  approvalPolicy: 'on-request' | 'never' | 'provider-agent-mode';
  sandbox: 'read-only' | 'workspace-write' | 'danger-full-access' | 'provider-managed';
  autoApprove: boolean;
  dangerouslySkipPermissions: boolean;
}

type PermissionAdapter = (mode: PermissionMode) => ProviderPermissionPolicy;

// Approve all stays on-request: Cortex's approval registry accepts each
// request, while Codex's "never" would decline approval-gated MCP tools.
const codexPolicy: PermissionAdapter = (mode) => ({
  approvalPolicy: mode === 'full' ? 'never' : 'on-request',
  sandbox: mode === 'full' ? 'danger-full-access' : mode === 'plan' ? 'read-only' : 'workspace-write',
  autoApprove: mode === 'approve-all' || mode === 'full',
  dangerouslySkipPermissions: false,
});

export const PROVIDER_PERMISSION_ADAPTERS: Record<EngineKind, PermissionAdapter> = {
  codex: codexPolicy,
  meta: codexPolicy,
  local: codexPolicy,
  claude: (mode) => ({
    approvalPolicy: mode === 'full' ? 'never' : 'on-request',
    sandbox: mode === 'plan' ? 'read-only' : mode === 'full' ? 'danger-full-access' : 'provider-managed',
    autoApprove: mode === 'approve-all' || mode === 'full',
    dangerouslySkipPermissions: mode === 'full',
  }),
  kimi: (mode) => ({
    approvalPolicy: mode === 'approve-all' || mode === 'full' ? 'never' : 'on-request',
    sandbox: mode === 'plan' ? 'read-only' : 'provider-managed',
    autoApprove: mode === 'approve-all' || mode === 'full',
    dangerouslySkipPermissions: false,
  }),
  grok: (mode) => ({
    approvalPolicy: mode === 'plan' ? 'on-request' : 'provider-agent-mode',
    sandbox: mode === 'plan' ? 'read-only' : 'provider-managed',
    autoApprove: mode !== 'plan',
    dangerouslySkipPermissions: false,
  }),
  antigravity: (mode) => ({
    approvalPolicy: mode === 'plan' ? 'on-request' : 'provider-agent-mode',
    sandbox: mode === 'plan' ? 'read-only' : 'provider-managed',
    autoApprove: mode !== 'plan',
    dangerouslySkipPermissions: mode !== 'plan',
  }),
};

export function providerPermissionPolicy(provider: EngineKind, mode: PermissionMode): ProviderPermissionPolicy {
  return PROVIDER_PERMISSION_ADAPTERS[provider](mode);
}
