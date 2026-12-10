export const CHROME_DEVTOOLS_TARGETS = ['isolated', 'cortex'] as const;
export type ChromeDevToolsTarget = (typeof CHROME_DEVTOOLS_TARGETS)[number];

export function normalizeChromeDevToolsTarget(value: unknown): ChromeDevToolsTarget {
  return value === 'cortex' ? 'cortex' : 'isolated';
}

export function chromeDevToolsTargetSystemPrompt(target: ChromeDevToolsTarget): string {
  if (target === 'cortex') {
    return 'Chrome DevTools target: Cortex Browser. The first-party Cortex MCP controls the visible signed-in browser. Use its browser_devtools_* tools for bounded diagnostics. Lighthouse is unavailable in this target. JavaScript, upload, emulation, dialogs, traces, and heap capture always require one-shot user approval.';
  }
  return 'Chrome DevTools target: Isolated Chrome. The chrome_devtools MCP controls a separate temporary headless Chrome profile with no Cortex Browser or personal Chrome cookies. Use cortex browser_* tools for the visible signed-in Cortex Browser. Do not claim evidence from one browser proves state in the other.';
}
