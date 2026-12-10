export const CLAUDE_LOGIN_REQUIRED_CODE = 'CLAUDE_LOGIN_REQUIRED';
export const CLAUDE_DESKTOP_REQUIRED_CODE = 'CLAUDE_DESKTOP_REQUIRED';
export const CLAUDE_LOGIN_URL = 'https://claude.ai/';
export const CLAUDE_CLI_LOGIN_REQUIRED_CODE = 'CLAUDE_CLI_LOGIN_REQUIRED';
export const CODEX_CLI_LOGIN_REQUIRED_CODE = 'CODEX_CLI_LOGIN_REQUIRED';
export const ANTIGRAVITY_CLI_LOGIN_REQUIRED_CODE = 'ANTIGRAVITY_CLI_LOGIN_REQUIRED';
export const ANTIGRAVITY_CLI_NOT_INSTALLED_CODE = 'ANTIGRAVITY_CLI_NOT_INSTALLED';
export const GROK_CLI_LOGIN_REQUIRED_CODE = 'GROK_CLI_LOGIN_REQUIRED';
export const GROK_CLI_NOT_INSTALLED_CODE = 'GROK_CLI_NOT_INSTALLED';
export const KIMI_CLI_LOGIN_REQUIRED_CODE = 'KIMI_CLI_LOGIN_REQUIRED';
export const KIMI_CLI_NOT_INSTALLED_CODE = 'KIMI_CLI_NOT_INSTALLED';
export const KIMI_CLI_PURCHASE_REQUIRED_CODE = 'KIMI_CLI_PURCHASE_REQUIRED';
export const PROVIDER_API_KEY_INVALID_CODE = 'PROVIDER_API_KEY_INVALID';

export function isProviderApiKeyInvalid(value: unknown): boolean {
  return !!value && typeof value === 'object' && (value as { code?: unknown }).code === PROVIDER_API_KEY_INVALID_CODE;
}

export function isClaudeCliLoginRequired(value: unknown): boolean {
  return !!value && typeof value === 'object' && (value as { code?: unknown }).code === CLAUDE_CLI_LOGIN_REQUIRED_CODE;
}

export function isCodexCliLoginRequired(value: unknown): boolean {
  return !!value && typeof value === 'object' && (value as { code?: unknown }).code === CODEX_CLI_LOGIN_REQUIRED_CODE;
}

export function isAntigravityCliLoginRequired(value: unknown): boolean {
  return !!value && typeof value === 'object' && (value as { code?: unknown }).code === ANTIGRAVITY_CLI_LOGIN_REQUIRED_CODE;
}

export function isAntigravityCliNotInstalled(value: unknown): boolean {
  if (!value) return false;
  if (typeof value === 'object' && (value as { code?: unknown }).code === ANTIGRAVITY_CLI_NOT_INSTALLED_CODE) return true;
  const text = value instanceof Error ? value.message : typeof value === 'string' ? value : JSON.stringify(value);
  return /Antigravity CLI.*not installed|agy.*not installed/i.test(text);
}

export function isGrokCliLoginRequired(value: unknown): boolean {
  return !!value && typeof value === 'object' && (value as { code?: unknown }).code === GROK_CLI_LOGIN_REQUIRED_CODE;
}

export function isGrokCliNotInstalled(value: unknown): boolean {
  if (!value) return false;
  if (typeof value === 'object' && (value as { code?: unknown }).code === GROK_CLI_NOT_INSTALLED_CODE) return true;
  const text = value instanceof Error ? value.message : typeof value === 'string' ? value : JSON.stringify(value);
  return /Grok Build CLI.*not installed|grok.*not installed/i.test(text);
}

export function isKimiCliLoginRequired(value: unknown): boolean {
  return !!value && typeof value === 'object' && (value as { code?: unknown }).code === KIMI_CLI_LOGIN_REQUIRED_CODE;
}

export function isKimiCliPurchaseRequired(value: unknown): boolean {
  return !!value && typeof value === 'object' && (value as { code?: unknown }).code === KIMI_CLI_PURCHASE_REQUIRED_CODE;
}

export function isKimiCliNotInstalled(value: unknown): boolean {
  if (!value) return false;
  if (typeof value === 'object' && (value as { code?: unknown }).code === KIMI_CLI_NOT_INSTALLED_CODE) return true;
  const text = value instanceof Error ? value.message : typeof value === 'string' ? value : JSON.stringify(value);
  return /Kimi Code CLI.*not installed|kimi.*not installed/i.test(text);
}

export function isClaudeDesktopRequiredCode(code?: string): boolean {
  return code === CLAUDE_DESKTOP_REQUIRED_CODE || code === CLAUDE_LOGIN_REQUIRED_CODE;
}
