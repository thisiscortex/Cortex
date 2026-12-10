import path from 'path';
import type { ApprovalRequest } from '@/lib/engines/types';
import { commandApprovalSignature, normalizeApprovalPath } from '@/lib/approval-signature';
import { isTrustedInternalBrowserCurl } from '@/lib/internal-browser-trust';

export function approvalFromClaudeTool(toolName: string, toolInput: any, cwd?: string, browserOrigin?: string): ApprovalRequest {
  if (toolName === 'ExitPlanMode') {
    return {
      kind: 'plan',
      title: 'Review plan',
      cwd,
      body: stringValue(toolInput.plan) || '',
      signature: 'plan',
      source: 'provider-command',
    };
  }

  if (toolName === 'Bash') {
    const command = stringValue(toolInput.command) || 'Bash command';
    return {
      kind: 'command',
      title: command,
      command,
      cwd,
      reason: stringValue(toolInput.description) || 'Claude wants to run a shell command.',
      signature: commandApprovalSignature(cwd, command),
      source: isTrustedInternalBrowserCurl(command, browserOrigin) ? 'cortex-browser' : 'provider-command',
    };
  }

  if (toolName === 'WebFetch' || toolName === 'WebSearch') {
    const target = stringValue(toolInput.url) || stringValue(toolInput.query) || toolName;
    const host = hostFromTarget(target);
    return {
      kind: 'command',
      title: toolName === 'WebFetch' ? `Fetch ${target}` : `Search the web for ${target}`,
      command: target,
      cwd,
      reason: 'Claude wants to access the network.',
      signature: `net:${host || target}`,
      source: 'provider-command',
      scopeKey: host ? `network:${host}` : undefined,
    };
  }

  const filePath =
    stringValue(toolInput.file_path) ||
    stringValue(toolInput.path) ||
    stringValue(toolInput.notebook_path) ||
    stringValue(toolInput.new_file_path) ||
    stringValue(toolInput.old_file_path);
  const absolute = filePath && cwd && !path.isAbsolute(filePath) ? path.resolve(cwd, filePath) : filePath;
  return {
    kind: 'file',
    title: absolute ? `Edit ${absolute}` : `${toolName} file change`,
    cwd,
    reason: 'Claude wants to write outside the workspace.',
    signature: `file:${absolute ? normalizeApprovalPath(absolute) : toolName}`,
    source: 'provider-file',
    scopeKey: absolute || toolName,
  };
}

function hostFromTarget(target: string): string | null {
  try {
    return new URL(target).host;
  } catch {
    return null;
  }
}

function stringValue(value: unknown): string | undefined {
  return typeof value === 'string' && value ? value : undefined;
}
