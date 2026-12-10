import { listInboundCallNotes } from '@/lib/local-concierge/inbound/notes';
import {
  localConciergeRendererError,
  localConciergeRendererResponse,
  requireLocalConciergeInboundRendererRequest,
  requireNoLocalConciergeRendererQuery,
} from '@/lib/local-concierge/renderer-route';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/** Read-only Finder-reveal feed. It never returns Markdown or transcript text. */
export async function GET(request: Request): Promise<Response> {
  try {
    const url = requireLocalConciergeInboundRendererRequest(request, { mutation: false });
    requireNoLocalConciergeRendererQuery(url);
    return localConciergeRendererResponse({ notes: listInboundCallNotes() });
  } catch (error) {
    return localConciergeRendererError(error);
  }
}
