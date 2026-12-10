const CLAUDE_LOGIN_REQUIRED_CODE = 'CLAUDE_LOGIN_REQUIRED';
const CLAUDE_DESKTOP_REQUIRED_CODE = 'CLAUDE_DESKTOP_REQUIRED';
const CODEX_CLI_LOGIN_REQUIRED_CODE = 'CODEX_CLI_LOGIN_REQUIRED';

export function isClaudeDesktopRequiredCode(code?: string): boolean {
  return code === CLAUDE_DESKTOP_REQUIRED_CODE || code === CLAUDE_LOGIN_REQUIRED_CODE;
}

export function isCodexCliLoginRequired(value: unknown): boolean {
  return !!value && typeof value === 'object' && (value as { code?: unknown }).code === CODEX_CLI_LOGIN_REQUIRED_CODE;
}
