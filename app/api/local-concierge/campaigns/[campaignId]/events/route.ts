import { localConciergeRuntime } from '@/lib/local-concierge/runtime';
import {
  campaignIdFromParam,
  localConciergeRendererError,
  localConciergeRendererResponse,
  rendererOwnerFromUrl,
  requireLocalConciergeRendererRequest,
} from '@/lib/local-concierge/renderer-route';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

function afterSequenceFromUrl(url: URL): number {
  const values = url.searchParams.getAll('afterSequence');
  if (!values.length) return 0;
  if (values.length !== 1 || !/^\d{1,15}$/.test(values[0])) {
    throw Object.assign(new Error('Invalid event cursor.'), { code: 'local_concierge_renderer_invalid_input' });
  }
  const cursor = Number(values[0]);
  if (!Number.isSafeInteger(cursor)) {
    throw Object.assign(new Error('Invalid event cursor.'), { code: 'local_concierge_renderer_invalid_input' });
  }
  return cursor;
}

/** Read sanitized campaign events after an optional monotonic cursor. */
export async function GET(
  request: Request,
  { params }: { params: Promise<{ campaignId: string }> },
): Promise<Response> {
  try {
    const url = requireLocalConciergeRendererRequest(request, { mutation: false });
    const owner = rendererOwnerFromUrl(url, ['afterSequence']);
    const { campaignId } = await params;
    return localConciergeRendererResponse({
      events: localConciergeRuntime().coordinator.readEvents(
        owner,
        campaignIdFromParam(campaignId),
        afterSequenceFromUrl(url),
      ),
    });
  } catch (error) {
    return localConciergeRendererError(error);
  }
}
