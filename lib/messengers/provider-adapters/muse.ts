import fs from 'node:fs';
import path from 'node:path';
import { getEngine } from '@/lib/engines';
import type { ApprovalRequest } from '@/lib/engines/types';
import { metaAccessMode } from '@/lib/meta-model-api/access-mode';
import type { WhatsAppProviderTurnAdapter, WhatsAppProviderTurnScope } from './index';

function canonical(value: string): string {
  try { return fs.realpathSync(value); } catch {
    const parent = path.dirname(value);
    try { return path.join(fs.realpathSync(parent), path.basename(value)); } catch { return path.resolve(value); }
  }
}

function inside(root: string, target: string): boolean {
  const relative = path.relative(canonical(root), canonical(target));
  return relative === '' || (!relative.startsWith(`..${path.sep}`) && relative !== '..' && !path.isAbsolute(relative));
}

export function museMessengerApprovalDecision(
  scope: WhatsAppProviderTurnScope,
  cwd: string,
  request: ApprovalRequest,
): 'allow' | 'deny' {
  if (scope !== 'company' || request.kind !== 'file' || typeof request.reason !== 'string') return 'deny';
  return path.isAbsolute(request.reason) && inside(cwd, request.reason) ? 'allow' : 'deny';
}

export const runMuseWhatsAppTurn: WhatsAppProviderTurnAdapter = async (input) => {
  if (metaAccessMode() !== 'subscription') {
    throw Object.assign(new Error('Switch Meta to Muse Code subscription before using it for WhatsApp.'), {
      code: 'muse_subscription_required',
    });
  }
  const result = await getEngine('meta').runTurn({
    sessionId: input.sessionId || undefined,
    prompt: input.prompt,
    systemPrompt: input.systemPrompt,
    cwd: input.cwd,
    permissionMode: 'default',
    messengerPolicy: { scope: input.scope, readDirs: input.readDirs },
    providerBrowserAccess: 'disabled',
    onApproval: async (request) => museMessengerApprovalDecision(input.scope, input.cwd, request),
    signal: input.signal,
  });
  return { sessionId: result.sessionId, slug: result.slug, reply: result.reply };
};
