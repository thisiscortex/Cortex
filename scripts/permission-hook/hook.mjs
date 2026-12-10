#!/usr/bin/env node
import { isInsideCwd } from './policy.mjs';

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

const input = await readStdinJson();
const toolName = String(input.tool_name || input.toolName || '');
const toolInput = objectValue(input.tool_input || input.toolInput);
const cwd = String(input.cwd || process.cwd());

try {
  const decision = await decide();
  printDecision(decision, decision === 'allow' ? 'Allowed by cortex approval policy.' : 'Denied by user.');
} catch (e) {
  printDecision('deny', e instanceof Error ? e.message : 'Approval hook failed.');
}

async function decide() {
  if (!toolName) return 'deny';
  if (process.env.APPROVAL_PERMISSION_MODE === 'approve-all') return 'allow';
  // The plan itself always needs a real look — never let it fall through to an
  // auto-allow rule, even though ExitPlanMode isn't a write/network/Bash tool.
  if (toolName === 'ExitPlanMode') return requestUserApproval();
  if (AUTO_ALLOW_TOOLS.has(toolName)) return 'allow';

  if (WRITE_TOOLS.has(toolName) && isInsideCwd(writePathFor(toolInput), cwd)) {
    return 'allow';
  }

  if (toolName === 'Bash' && isInternalBrowserCurl(toolInput.command)) {
    return 'allow';
  }

  if (toolName === 'Bash' || WRITE_TOOLS.has(toolName) || NETWORK_TOOLS.has(toolName)) {
    return requestUserApproval();
  }

  return 'allow';
}

function isInternalBrowserCurl(command) {
  if (typeof command !== 'string') return false;
  const value = command.trim();
  if (!/^curl(?:\s|$)/.test(value)) return false;
  if (/[;&|`<>]|\$\(/.test(value)) return false;
  if (/\s(?:-o|--output|-O|--remote-name|--config|-K|-T|--upload-file)(?:\s|=|$)/.test(value)) return false;

  const urls = value.match(/https?:\/\/[^\s'"]+/g) || [];
  return urls.filter(isInternalBrowserUrl).length === 1;
}

function isInternalBrowserUrl(value) {
  try {
    const url = new URL(value);
    return url.protocol === 'http:' &&
      (url.hostname === '127.0.0.1' || url.hostname === 'localhost') &&
      url.pathname === '/api/internal-browser';
  } catch {
    return false;
  }
}

async function requestUserApproval() {
  const turnId = process.env.APPROVAL_TURN_ID;
  const baseUrl = process.env.APPROVAL_BASE_URL;
  if (!turnId || !baseUrl) {
    throw new Error('Approval hook is missing APPROVAL_TURN_ID or APPROVAL_BASE_URL.');
  }

  const url = new URL('/api/approvals/request', baseUrl);
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ turnId, toolName, toolInput, cwd }),
  });

  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `Approval request failed (${res.status})`);
  if (data.decision === 'allow' || data.decision === 'allow_always') return 'allow';
  return 'deny';
}

function printDecision(permissionDecision, permissionDecisionReason) {
  console.log(JSON.stringify({
    hookSpecificOutput: {
      hookEventName: 'PreToolUse',
      permissionDecision,
      permissionDecisionReason,
    },
  }));
}

function writePathFor(toolInput) {
  return toolInput.file_path || toolInput.path || toolInput.notebook_path || toolInput.new_file_path || toolInput.old_file_path;
}

function objectValue(value) {
  return value && typeof value === 'object' && !Array.isArray(value) ? value : {};
}

async function readStdinJson() {
  let raw = '';
  for await (const chunk of process.stdin) raw += chunk;
  try {
    return JSON.parse(raw || '{}');
  } catch {
    return {};
  }
}
