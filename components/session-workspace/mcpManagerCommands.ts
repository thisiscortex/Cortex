import type { Provider } from './types';

const supported: Record<Provider, boolean> = { claude: true, codex: true, meta: true, local: true, antigravity: true, grok: false, kimi: false };

export function supportsMcpManager(provider: Provider): boolean {
  return supported[provider];
}

export function canOpenMcpCommand(provider: Provider, text: string): boolean {
  return supportsMcpManager(provider) && isMcpManagerCommand(text)
    && (provider !== 'antigravity' || /^\/mcp\s*$/i.test(text));
}

export function isMcpManagerCommand(text: string): boolean {
  return /^\/(?:mcp|plugin)\s*$/i.test(text);
}

export function mcpManagerViewForCommand(text: string): 'mcp' | 'plugins' {
  return /^\/plugin\s*$/i.test(text) ? 'plugins' : 'mcp';
}
