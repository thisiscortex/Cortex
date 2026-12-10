import { readInboundCallNote } from '@/lib/local-concierge/inbound/notes';
import {
  localConciergeRendererError,
  localConciergeRendererResponse,
  requireLocalConciergeInboundRendererRequest,
  requireNoLocalConciergeRendererQuery,
} from '@/lib/local-concierge/renderer-route';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/** Read one exact saved note for the trusted renderer's plain-text viewer. */
export async function GET(
  request: Request,
  { params }: { params: Promise<{ fileName: string }> },
): Promise<Response> {
  try {
    const url = requireLocalConciergeInboundRendererRequest(request, { mutation: false });
    requireNoLocalConciergeRendererQuery(url);
    const { fileName } = await params;
    return localConciergeRendererResponse({ note: readInboundCallNote({ fileName }) });
  } catch (error) {
    return localConciergeRendererError(error);
  }
}
