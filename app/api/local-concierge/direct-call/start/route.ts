import { randomBytes, randomUUID } from 'node:crypto';
import { CALL_ASSISTANT_COMMAND_PREFIX } from '@/lib/local-concierge/authority';
import { resolveContactNumber } from '@/lib/local-concierge/contacts';
import { localConciergeFeatureFlags } from '@/lib/local-concierge/feature-flags';
import { outboundCallCommand } from '@/lib/local-concierge/outbound-command';
import {
  directCallInputFromRenderer,
  exactRendererObject,
  localConciergeRendererError,
  localConciergeRendererResponse,
  readLocalConciergeRendererJson,
  requireLocalConciergeDirectCallRendererRequest,
  requireNoLocalConciergeRendererQuery,
} from '@/lib/local-concierge/renderer-route';
import { localConciergeRuntime } from '@/lib/local-concierge/runtime';
import type { CampaignOwner } from '@/lib/local-concierge/types';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * The Call button: one click in the Call Assistant window dials one number.
 * The click is the user's authority, recorded the same way a chat message's
 * is, so recording, transcript and summary follow the one outbound path.
 */
export async function POST(request: Request): Promise<Response> {
  try {
    const url = requireLocalConciergeDirectCallRendererRequest(request, { mutation: true });
    requireNoLocalConciergeRendererQuery(url);
    const body = exactRendererObject(await readLocalConciergeRendererJson(request), ['phoneNumber', 'locale']);
    const command = outboundCallCommand(String(body.locale));
    let target = body.phoneNumber;
    // Letters mean a contact name. A unique match dials; anything else is shown.
    if (typeof target === 'string' && /\p{L}/u.test(target) && target.length <= 60) {
      const found = await resolveContactNumber(target);
      if (found.status !== 'one') {
        return localConciergeRendererResponse({ matches: found.status === 'many' ? found.matches : [] });
      }
      target = found.contact.phone;
    }
    const { phoneNumber, purpose } = directCallInputFromRenderer({
      phoneNumber: target,
      purpose: `${CALL_ASSISTANT_COMMAND_PREFIX}${command}`,
    });
    const owner: CampaignOwner = { provider: 'codex', sessionId: `call-ui-${randomUUID()}` };
    const intentEvidence = {
      id: randomUUID(),
      campaignId: null,
      owner,
      turnId: `call-button-${randomUUID()}`,
      messageDigest: randomBytes(32).toString('hex'),
      createdAt: new Date().toISOString(),
      explicitCallConsent: true,
    };
    const { coordinator } = localConciergeRuntime();
    const staged = coordinator.createDirectCallFromTurnEvidence({ owner, phoneNumber, purpose, intentEvidence });
    coordinator.authorizeDirectCallFromTurnEvidence({ owner, campaignId: staged.id, intentEvidence });
    const flags = localConciergeFeatureFlags();
    const phoneLinkOnly = process.platform === 'win32'
      && flags.windowsPhoneLinkHandoff && !flags.windowsPhoneAutomation;
    // Dialing outlives this request; the card polls the campaign, which carries
    // the reason when a call cannot start.
    void (phoneLinkOnly
      ? coordinator.handoffToWindowsPhoneLink(owner, staged.id)
      : coordinator.startAutomatedDirectCall(owner, staged.id)
    ).catch(async () => {
      // Some refusals leave the campaign waiting; end only those, so that a
      // recorded reason is never overwritten.
      if (coordinator.get(owner, staged.id).status === 'awaiting_call_authority') {
        await coordinator.stop(owner, staged.id);
      }
    }).catch(() => undefined);
    return localConciergeRendererResponse({ campaignId: staged.id, owner });
  } catch (error) {
    return localConciergeRendererError(error);
  }
}
