import { isInsideCwd } from '@/scripts/permission-hook/policy.mjs';

// Server-side mirror of scripts/permission-hook/hook.mjs. The Claude CLI posts
// PreToolUse to /api/approvals/hook (an HTTP hook) so a tool call no longer
// spawns the Electron binary, which flashed a second Dock tile on macOS.
const AUTO_ALLOW_TOOLS = new Set([
  'AskUserQuestion',
  'mcp__cortex_context__ask_user_question',
  'Glob',
  'Grep',
  'LS',
  'NotebookRead',
  'Read',
  'TodoWrite',
  'ToolSearch',
]);
const WRITE_TOOLS = new Set(['Edit', 'MultiEdit', 'NotebookEdit', 'Write']);
const NETWORK_TOOLS = new Set(['WebFetch', 'WebSearch']);

export type ApprovalHookVerdict = 'allow' | 'deny' | 'ask';

export function decideApprovalHook(
  toolName: string,
  toolInput: Record<string, unknown>,
  cwd: string,
  permissionMode: string | null,
): ApprovalHookVerdict {
  if (!toolName) return 'deny';
  if (permissionMode === 'approve-all') return 'allow';
  if (toolName === 'ExitPlanMode') return 'ask';
  if (AUTO_ALLOW_TOOLS.has(toolName)) return 'allow';
  if (WRITE_TOOLS.has(toolName) && isInsideCwd(writePathFor(toolInput), cwd)) return 'allow';
  if (toolName === 'Bash' && isInternalBrowserCurl(toolInput.command)) return 'allow';
  if (toolName === 'Bash' || WRITE_TOOLS.has(toolName) || NETWORK_TOOLS.has(toolName)) return 'ask';
  return 'allow';
}

function writePathFor(toolInput: Record<string, unknown>): string | undefined {
  const value = toolInput.file_path || toolInput.path || toolInput.notebook_path || toolInput.new_file_path || toolInput.old_file_path;
  return typeof value === 'string' ? value : undefined;
}

function isInternalBrowserCurl(command: unknown): boolean {
  if (typeof command !== 'string') return false;
  const value = command.trim();
  if (!/^curl(?:\s|$)/.test(value)) return false;
  if (/[;&|`<>]|\$\(/.test(value)) return false;
  if (/\s(?:-o|--output|-O|--remote-name|--config|-K|-T|--upload-file)(?:\s|=|$)/.test(value)) return false;
  const urls = value.match(/https?:\/\/[^\s'"]+/g) || [];
  return urls.filter(isInternalBrowserUrl).length === 1;
}

function isInternalBrowserUrl(value: string): boolean {
  try {
    const url = new URL(value);
    return url.protocol === 'http:' &&
      (url.hostname === '127.0.0.1' || url.hostname === 'localhost') &&
      url.pathname === '/api/internal-browser';
  } catch {
    return false;
  }
}
