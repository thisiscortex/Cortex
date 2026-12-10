import { listWindowsInboundCallNotes } from '@/lib/local-concierge/inbound/windows/notes';
import {
  localConciergeRendererError,
  localConciergeRendererResponse,
  requireNoLocalConciergeRendererQuery,
  requireWindowsInboundRendererRequest,
} from '@/lib/local-concierge/renderer-route';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/** Read-only Windows Call Assistant report feed; it never returns note content. */
export async function GET(request: Request): Promise<Response> {
  try {
    const url = requireWindowsInboundRendererRequest(request, { mutation: false });
    requireNoLocalConciergeRendererQuery(url);
    return localConciergeRendererResponse({ notes: listWindowsInboundCallNotes() });
  } catch (error) {
    return localConciergeRendererError(error);
  }
}
