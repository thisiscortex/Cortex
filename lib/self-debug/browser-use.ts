import { beginFeatureRecord, featureStage, finishFeatureRecord } from './feature-store';
import { FEATURE_DIAGNOSTIC_HEADER, FEATURE_TARGET_HEADER, featureIdentity, featureJson } from './features';

interface Reads { snapshot: () => Promise<Response>; diagnostics: (pageId: string) => Promise<Response>; }
const CONCURRENT_BEFORE = new Set(['click', 'type', 'press', 'scroll', 'hover', 'wait-for', 'select-option', 'drag']);
const READ_ACTIONS = new Set(['network-summary', 'console-summary', 'diagnostics-summary', 'network-body', 'context-summary']);
async function metadata(read: () => Promise<Response>): Promise<Record<string, any> | null> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try { return await Promise.race([read().then(res => res.ok ? featureJson(res) : null).catch(() => null),
    new Promise<null>(resolve => { timer = setTimeout(() => resolve(null), 1500); })]); }
  finally { if (timer) clearTimeout(timer); }
}
function pageAt(snapshot: Record<string, any> | null, requested: unknown) {
  const id = featureIdentity(requested) ?? featureIdentity(snapshot?.activePageId);
  const page = [...(Array.isArray(snapshot?.pages) ? snapshot.pages : []), ...(Array.isArray(snapshot?.popups) ? snapshot.popups : [])].find(item => item.id === id);
  return { pageId: id ?? 'unavailable', epoch: Number.isSafeInteger(page?.epoch) && page.epoch >= 0 ? page.epoch as number : null };
}
function errorCode(message: unknown, status: number): string {
  const text = typeof message === 'string' ? message : '';
  if (/stale|epoch|reference.*invalid|unknown.*ref/i.test(text)) return 'stale_reference';
  if (/timed? out|timeout/i.test(text)) return 'action_timeout';
  if (/bridge|electron|ECONNREFUSED/i.test(text)) return 'bridge_unavailable';
  if (/navigat|page.*closed|target.*closed/i.test(text)) return 'page_changed';
  if (/cancel|abort/i.test(text)) return 'action_cancelled';
  return status === 403 ? 'authority_denied' : status === 404 ? 'target_not_found' : 'browser_action_failed';
}
function actionTime(entry: any, pageId: string, start: number, end: number): boolean {
  const at = typeof entry?.timestamp === 'number' ? entry.timestamp : Date.parse(entry?.timestamp);
  return entry?.pageId === pageId && Number.isFinite(at) && at >= start && at <= end;
}
function networkOrigin(value: unknown): string | undefined {
  try { const url = new URL(String(value)); return ['http:', 'https:'].includes(url.protocol) ? url.origin : undefined; }
  catch { return undefined; }
}

/** Passive action observer. Reads reuse the caller's browser capability; no action is replayed. */
export async function withBrowserUseDiagnostics(body: Record<string, any>, perform: () => Promise<Response>, reads: Reads): Promise<Response> {
  const action = typeof body.action === 'string' ? body.action : '';
  if (READ_ACTIONS.has(action)) return perform();
  // The "before" snapshot only feeds page identity into the diagnostic record.
  // For actions that cannot change which page or epoch is active it is read
  // while the action runs instead of ahead of it (it is dispatched first, so the
  // bridge answers it before the action's own input lands), which removes one
  // serial round trip per action. Actions that create, close, switch or navigate
  // pages keep the strict before-then-act order.
  const beforeRead = metadata(reads.snapshot);
  const concurrent = CONCURRENT_BEFORE.has(action);
  const requestedPage = body.pageId ?? (['activate-page', 'close-page'].includes(action) ? body.id : undefined);
  const open = (snapshot: Record<string, any> | null) => {
    const target = pageAt(snapshot, requestedPage);
    const opened = beginFeatureRecord({ feature: 'browser-use', ...target }, action);
    featureStage(opened, 'page_before', { ...target, running: snapshot?.running, source: snapshot?.engine ?? 'snapshot_unavailable' });
    const reference = typeof body.ref === 'string' ? /^e(\d+)-\d+$/.exec(body.ref) : null;
    if (reference) featureStage(opened, 'reference', { epoch: Number(reference[1]) });
    return { page: target, record: opened };
  };
  let before: Record<string, any> | null = concurrent ? null : await beforeRead;
  let begun = concurrent ? null : open(before);
  const start = Date.now();
  const response = await perform();
  if (concurrent) { before = await beforeRead; begun = open(before); }
  const { page, record } = begun!;
  const result = response.ok ? null : await featureJson(response);
  const end = Date.now();
  featureStage(record, 'action_response', { status: response.status, durationMs: end - start });
  if (!response.ok) {
    const after = await metadata(reads.snapshot);
    const afterPage = pageAt(after, page.pageId);
    const activePageChanged = !featureIdentity(requestedPage) && before?.activePageId !== after?.activePageId;
    const sameScope = before && after && !activePageChanged && page.epoch !== null && afterPage.epoch === page.epoch;
    featureStage(record, 'page_after', { afterEpoch: afterPage.epoch, navigationChanged: page.epoch !== afterPage.epoch,
      scopeChanged: !sameScope, pageId: featureIdentity(after?.activePageId), source: after ? 'snapshot' : 'snapshot_unavailable' });
    if (sameScope) {
      const logs = await metadata(() => reads.diagnostics(page.pageId));
      const network = (Array.isArray(logs?.network?.entries) ? logs.network.entries : []).filter((entry: any) => actionTime(entry, page.pageId, start, end)).slice(-12);
      const consoleEntries = (Array.isArray(logs?.console?.entries) ? logs.console.entries : []).filter((entry: any) => actionTime(entry, page.pageId, start, end)).slice(-8);
      for (const entry of network) featureStage(record, 'network', { requestId: entry.requestId, method: entry.method,
        resourceType: entry.resourceType, status: entry.status, origin: networkOrigin(entry.url), code: entry.type === 'failed' ? 'network_failed' : entry.type });
      for (const entry of consoleEntries) featureStage(record, 'console', { level: entry.type });
      featureStage(record, 'diagnostics', { networkCount: network.length, consoleCount: consoleEntries.length, source: logs ? 'captured' : 'unavailable' });
    }
    finishFeatureRecord(record, 'failed', { code: errorCode(result?.error ?? result?.message, response.status), status: response.status });
    // Error responses already contain JSON. The bounded projection also reaches agent tool results.
    if (result) {
      const headers = new Headers(response.headers); headers.delete('content-length');
      const enriched = Response.json({ ...result, diagnosticContext: record }, { status: response.status, headers });
      enriched.headers.set(FEATURE_DIAGNOSTIC_HEADER, record.incidentId);
      enriched.headers.set(FEATURE_TARGET_HEADER, JSON.stringify(record.target));
      return enriched;
    }
  } else finishFeatureRecord(record, 'succeeded');
  response.headers.set(FEATURE_DIAGNOSTIC_HEADER, record.incidentId);
  response.headers.set(FEATURE_TARGET_HEADER, JSON.stringify(record.target));
  return response;
}
