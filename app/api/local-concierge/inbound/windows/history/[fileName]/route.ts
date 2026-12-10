import { readWindowsInboundCallNote } from '@/lib/local-concierge/inbound/windows/notes';
import {
  localConciergeRendererError,
  localConciergeRendererResponse,
  requireNoLocalConciergeRendererQuery,
  requireWindowsInboundRendererRequest,
} from '@/lib/local-concierge/renderer-route';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/** Read one exact bounded report for the trusted Windows renderer. */
export async function GET(
  request: Request,
  { params }: { params: Promise<{ fileName: string }> },
): Promise<Response> {
  try {
    const url = requireWindowsInboundRendererRequest(request, { mutation: false });
    requireNoLocalConciergeRendererQuery(url);
    const { fileName } = await params;
    return localConciergeRendererResponse({ note: readWindowsInboundCallNote({ fileName }) });
  } catch (error) {
    return localConciergeRendererError(error);
  }
}
