/**
 * Process-level Codex overrides used when Cortex must be the only browser
 * authority. They disable every Codex Browser Use surface without removing the
 * host-provided relay tool that routes work back into Cortex.
 */
export const CODEX_BROWSER_DISABLED_CONFIG = [
  // Responses web search is controlled by a top-level policy. The feature
  // switches below do not disable the native `web_search` tool by themselves.
  'web_search="disabled"',
  // Browser Use is also shipped as a bundled plugin/skill. The feature-level
  // browser switches below do not remove that skill, so a realtime executor
  // can otherwise still call node_repl -> agent.browsers and escape Cortex.
  'features.plugins=false',
  'features.browser_use=false',
  'features.browser_use_external=false',
  'features.browser_use_full_cdp_access=false',
  'features.in_app_browser=false',
  'features.standalone_web_search=false',
] as const;

export function codexBrowserDisabledConfig(): string[] {
  return [...CODEX_BROWSER_DISABLED_CONFIG];
}
