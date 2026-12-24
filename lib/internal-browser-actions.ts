export type InternalBrowserActionGroup =
  | 'lifecycle'
  | 'interaction'
  | 'recording'
  | 'context'
  | 'extension'
  | 'wallet'
  | 'diagnostics'
  | 'injection'
  | 'history'
  | 'product'
  | 'destructive';

export type InternalBrowserActionExposure = 'agent' | 'renderer' | 'server-only';

export interface InternalBrowserActionDefinition {
  name: string;
  group: InternalBrowserActionGroup;
  exposure: InternalBrowserActionExposure;
  trusted: true;
}

function actions(group: InternalBrowserActionGroup, exposure: InternalBrowserActionExposure, names: string[]): InternalBrowserActionDefinition[] {
  return names.map((name) => ({ name, group, exposure, trusted: true as const }));
}

export const INTERNAL_BROWSER_ACTIONS: readonly InternalBrowserActionDefinition[] = [
  ...actions('lifecycle', 'agent', ['start', 'navigate', 'stop', 'focus', 'back', 'forward', 'reload', 'new-page', 'activate-page', 'close-page', 'auth-fallback', 'set-viewport']),
  // Renderer-only: moving a page into its own OS window is a workspace gesture
  // the user performs, not something an agent should do behind their back.
  ...actions('lifecycle', 'renderer', ['open-page-window', 'adopt-workspace-owner']),
  ...actions('product', 'renderer', ['start-whop-purchase-restore', 'cancel-whop-purchase-restore']),
  ...actions('interaction', 'agent', [
    'page-text',
    'query-elements',
    'inspect',
    'click',
    'type',
    'press',
    'scroll',
    'hover',
    'select-option',
    'drag',
    'wait-for',
    'fill-form',
    'upload-file',
    'handle-dialog',
  ]),
  ...actions('recording', 'agent', ['start-recording', 'stop-recording', 'cancel-recording', 'record-viewport', 'save-action-recording', 'remove-saved-action-recording', 'clear-saved-action-recordings']),
  ...actions('context', 'agent', ['clear-context', 'remove-context', 'context-summary']),
  ...actions('extension', 'agent', ['extension-list', 'list-extensions', 'extension-dev-context', 'extension-inspect', 'extension-logs', 'extension-clear-logs', 'extension-probe', 'extension-eval', 'extension-trigger-action', 'extension-install-unpacked', 'install-extension', 'extension-sync-source', 'extension-reload', 'reload-extension', 'remove-extension', 'toggle-extension']),
  ...actions('wallet', 'agent', ['wallet-status', 'wallet-request', 'wallet-connect', 'wallet-resolve-chain', 'wallet-resolve-asset', 'wallet-prepare-transfer', 'wallet-submit-transfer', 'wallet-tx-receipt', 'wallet-approval-status', 'wallet-auto-policy-set', 'wallet-auto-policy-status', 'wallet-auto-policy-clear']),
  ...actions('diagnostics', 'agent', [
    'network-summary', 'network-body', 'console-summary', 'diagnostics-summary', 'clear-network', 'clear-console', 'clear-diagnostics',
    'devtools-read', 'devtools-evaluate', 'devtools-emulate', 'devtools-profile', 'devtools-cleanup',
  ]),
  // Agent script/CSS injection. The route requires a provider turn authority
  // and mandatory approval for run/register; the Electron bridge additionally
  // requires the host bridge token (electron/internal-browser-injection.js).
  ...actions('injection', 'agent', ['inject-run', 'inject-register', 'inject-register-css', 'inject-list', 'inject-remove']),
  ...actions('history', 'agent', ['history-list', 'history-top-sites', 'history-clear']),
  ...actions('destructive', 'agent', ['clear-data']),
  ...actions('product', 'server-only', ['web-conversation', 'capture-postiz-provider', 'capture-whop-license', 'skool-request', 'setup-voice-api-key', 'setup-github-pat', 'cancel-github-pat-setup', 'ai-trader-status', 'ai-trader-get-config', 'ai-trader-update-config', 'ai-trader-update-prompts', 'ai-trader-providers', 'ai-trader-provider-models', 'ai-trader-select-provider', 'ai-trader-test-provider', 'ai-trader-set-coins', 'ai-trader-capture-charts', 'ai-trader-prepare-trades', 'ai-trader-execute-prepared-trade', 'ai-trader-cancel-order', 'ai-trader-close-position', 'ai-trader-update-tp-sl', 'ai-trader-stop']),
];

const BY_NAME = new Map(INTERNAL_BROWSER_ACTIONS.map((entry) => [entry.name, entry]));

export const AGENT_INTERNAL_BROWSER_ACTIONS = INTERNAL_BROWSER_ACTIONS
  .filter((entry) => entry.exposure === 'agent')
  .map((entry) => entry.name);

export function internalBrowserActionDefinition(name: string): InternalBrowserActionDefinition | undefined {
  return BY_NAME.get(name);
}

export function finiteInternalBrowserActionNumber(value: unknown): number | null {
  if (typeof value !== 'number' && typeof value !== 'string') return null;
  if (typeof value === 'string' && !value.trim()) return null;
  const number = Number(value);
  return Number.isFinite(number) ? number : null;
}
