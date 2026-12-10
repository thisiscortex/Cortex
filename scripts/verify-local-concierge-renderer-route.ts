import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

// Load every route after choosing an isolated state root. `lib/paths.ts`
// resolves STATE_DIR at module evaluation time, so static imports would leak
// this verifier into a developer's durable Concierge state.
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'cortex-local-concierge-renderer-route-'));
const previous = {
  CORTEX_PROJECT_DIR: process.env.CORTEX_PROJECT_DIR,
  CORTEX_LOCAL_CONCIERGE_ENABLED: process.env.CORTEX_LOCAL_CONCIERGE_ENABLED,
  CORTEX_LOCAL_CONCIERGE_UI: process.env.CORTEX_LOCAL_CONCIERGE_UI,
  CORTEX_LOCAL_CONCIERGE_DIRECT_CALL: process.env.CORTEX_LOCAL_CONCIERGE_DIRECT_CALL,
  CORTEX_LOCAL_CONCIERGE_PLACES_SEARCH: process.env.CORTEX_LOCAL_CONCIERGE_PLACES_SEARCH,
  CORTEX_LOCAL_CONCIERGE_ASSISTED_DIAL: process.env.CORTEX_LOCAL_CONCIERGE_ASSISTED_DIAL,
  CORTEX_LOCAL_CONCIERGE_MACOS_CONTINUITY_HANDOFF: process.env.CORTEX_LOCAL_CONCIERGE_MACOS_CONTINUITY_HANDOFF,
  CORTEX_LOCAL_CONCIERGE_WINDOWS_PHONE_LINK_HANDOFF: process.env.CORTEX_LOCAL_CONCIERGE_WINDOWS_PHONE_LINK_HANDOFF,
  CORTEX_LOCAL_CONCIERGE_BUSINESS_CALL_REALTIME: process.env.CORTEX_LOCAL_CONCIERGE_BUSINESS_CALL_REALTIME,
  ELECTRON_LOCAL_CONCIERGE_HOST_URL: process.env.ELECTRON_LOCAL_CONCIERGE_HOST_URL,
  ELECTRON_LOCAL_CONCIERGE_HOST_TOKEN: process.env.ELECTRON_LOCAL_CONCIERGE_HOST_TOKEN,
  ELECTRON_LOCAL_CONCIERGE_CAPABILITY_KEY: process.env.ELECTRON_LOCAL_CONCIERGE_CAPABILITY_KEY,
};
process.env.CORTEX_PROJECT_DIR = root;
process.env.CORTEX_LOCAL_CONCIERGE_ENABLED = '1';
process.env.CORTEX_LOCAL_CONCIERGE_UI = '1';
process.env.CORTEX_LOCAL_CONCIERGE_DIRECT_CALL = '1';

const ORIGIN = 'http://127.0.0.1:43124';
const OWNER = { provider: 'codex', sessionId: 'renderer-route-owner' } as const;
const RAW_PHONE = '+84901234567';
const DIRECT_PHONE = '+84987654321';
const DIRECT_PURPOSE = 'Ask when they will be home and what they want for dinner.';

function hotelSpec(): Record<string, unknown> {
  return {
    schemaVersion: 1,
    category: 'hotel',
    intent: 'reservation',
    timezone: 'Asia/Ho_Chi_Minh',
    location: {
      kind: 'explicit_area',
      label: 'District 3, Ho Chi Minh City',
      countryCode: 'VN',
      coordinates: { latitude: 10.7829, longitude: 106.6841 },
    },
    radiusMeters: 1_500,
    preferredLanguage: 'vi',
    callBudget: { maxAttempts: 1, maxTotalCallDurationMs: 120_000, allowBusyOrNoAnswerRetry: false },
    timeBudget: { maxWallClockMs: 600_000 },
    contactWindow: { kind: 'anytime' },
    caller: { displayName: 'Renderer verifier' },
    template: {
      kind: 'hotel',
      checkInAt: '2026-08-14T14:00:00+07:00',
      checkOutAt: '2026-08-15T12:00:00+07:00',
      roomCount: 1,
      guestCount: 1,
      bedRequirement: 'queen',
      requiredAmenities: [],
      preferredAmenities: [],
      price: { maximumTotal: { amountMinor: 2_000_000, currency: 'VND' }, taxIncluded: true },
      cancellation: { allowUnknown: true },
    },
  };
}

function uiHeaders(input: { mutation?: boolean; origin?: string; host?: string; header?: boolean; contentType?: boolean } = {}): HeadersInit {
  const headers: Record<string, string> = {
    host: input.host ?? '127.0.0.1:43124',
  };
  if (input.header !== false) headers['x-cortex-local-concierge-ui'] = '1';
  if (input.contentType !== false) headers['content-type'] = 'application/json';
  if (input.mutation) headers.origin = input.origin ?? ORIGIN;
  return headers;
}

function ownerQuery(owner: { provider: string; sessionId: string } = OWNER): string {
  return new URLSearchParams({ provider: owner.provider, sessionId: owner.sessionId }).toString();
}

async function json(response: Response): Promise<Record<string, unknown>> {
  return await response.json() as Record<string, unknown>;
}

try {
  const [
    campaignsRoute,
    directCallRoute,
    campaignRoute,
    directReviewRoute,
    searchRoute,
    requestCallAuthorityRoute,
    approveRoute,
    macosPhoneHandoffRoute,
    windowsPhoneHandoffRoute,
    startAiAfterCallConnectedRoute,
    stopAiRoute,
    stopRoute,
    eventsRoute,
    readinessRoute,
    runtimeModule,
    schema,
    places,
  ] = await Promise.all([
    import('../app/api/local-concierge/campaigns/route'),
    import('../app/api/local-concierge/direct-call/route'),
    import('../app/api/local-concierge/campaigns/[campaignId]/route'),
    import('../app/api/local-concierge/campaigns/[campaignId]/direct-review/route'),
    import('../app/api/local-concierge/campaigns/[campaignId]/search/route'),
    import('../app/api/local-concierge/campaigns/[campaignId]/request-call-authority/route'),
    import('../app/api/local-concierge/campaigns/[campaignId]/approve-call/route'),
    import('../app/api/local-concierge/campaigns/[campaignId]/open-macos-phone/route'),
    import('../app/api/local-concierge/campaigns/[campaignId]/open-phone-link/route'),
    import('../app/api/local-concierge/campaigns/[campaignId]/start-ai-after-call-connected/route'),
    import('../app/api/local-concierge/campaigns/[campaignId]/stop-ai/route'),
    import('../app/api/local-concierge/campaigns/[campaignId]/stop/route'),
    import('../app/api/local-concierge/campaigns/[campaignId]/events/route'),
    import('../app/api/local-concierge/readiness/route'),
    import('../lib/local-concierge/runtime'),
    import('../lib/local-concierge/schema'),
    import('../lib/local-concierge/places/types'),
  ]);

  const isWindows = process.platform === 'win32';
  const phoneHandoffRoute = isWindows ? windowsPhoneHandoffRoute : macosPhoneHandoffRoute;
  const phoneHandoffPath = isWindows ? 'open-phone-link' : 'open-macos-phone';
  const phoneHandoffFlag = isWindows
    ? 'CORTEX_LOCAL_CONCIERGE_WINDOWS_PHONE_LINK_HANDOFF'
    : 'CORTEX_LOCAL_CONCIERGE_MACOS_CONTINUITY_HANDOFF';
  const phoneHandoffDisabledCode = isWindows
    ? 'local_concierge_phone_link_handoff_not_enabled'
    : 'local_concierge_macos_handoff_not_enabled';
  const phoneHandoffUnavailableCode = isWindows
    ? 'local_concierge_phone_link_handoff_unavailable'
    : 'local_concierge_macos_handoff_unavailable';

  // Header-only requests are insufficient. Electron/Next may serialize the
  // same local server as localhost or 127.0.0.1, so the guard accepts aliases
  // only when they remain http loopback on the same port; a raw Host cannot
  // rebind a request URL to a different loopback spelling.
  process.env.CORTEX_LOCAL_CONCIERGE_UI = '0';
  const hiddenByDefault = await readinessRoute.GET(new Request(`${ORIGIN}/api/local-concierge/readiness`, {
    headers: uiHeaders(),
  }));
  assert.equal(hiddenByDefault.status, 404, 'the renderer surface must be hidden unless its independent UI flag is enabled');
  process.env.CORTEX_LOCAL_CONCIERGE_UI = '1';
  const noHeader = await readinessRoute.GET(new Request(`${ORIGIN}/api/local-concierge/readiness`, {
    headers: uiHeaders({ header: false }),
  }));
  assert.equal(noHeader.status, 403);
  const loopbackAlias = await readinessRoute.GET(new Request(`${ORIGIN}/api/local-concierge/readiness`, {
    headers: uiHeaders({ host: 'localhost:43124' }),
  }));
  assert.equal(loopbackAlias.status, 200, 'localhost and 127.0.0.1 must be compatible loopback aliases');
  const ipv6Alias = await readinessRoute.GET(new Request('http://[::1]:43124/api/local-concierge/readiness', {
    headers: uiHeaders({ host: 'localhost:43124' }),
  }));
  assert.equal(ipv6Alias.status, 200, '[::1] must remain a compatible loopback alias on the same port');
  const wrongPort = await readinessRoute.GET(new Request(`${ORIGIN}/api/local-concierge/readiness`, {
    headers: uiHeaders({ host: 'localhost:43125' }),
  }));
  assert.equal(wrongPort.status, 403, 'a loopback alias on another port must remain forbidden');
  const readiness = await readinessRoute.GET(new Request(`${ORIGIN}/api/local-concierge/readiness`, {
    headers: uiHeaders(),
  }));
  assert.equal(readiness.status, 200);
  assert.deepEqual((await json(readiness)).readiness, {
    available: true,
    discoveryEnabled: false,
    directCallStagingEnabled: true,
    macosPhoneHandoffEnabled: false,
    phoneLinkHandoffEnabled: false,
    windowsCallAudioEnabled: false,
    businessCallRealtimeEnabled: false,
    physicalDialing: { supported: false, ready: false, reason: 'native_not_certified' },
    unattendedCampaigns: false,
  });

  // Direct numbers are a separate capability: a valid renderer surface is
  // still not enough until the distinct root-gated opt-in is enabled. This
  // happens before body parsing, so duplicate values cannot influence state.
  process.env.CORTEX_LOCAL_CONCIERGE_DIRECT_CALL = '0';
  const directHidden = await directCallRoute.POST(new Request(`${ORIGIN}/api/local-concierge/direct-call?${ownerQuery()}`, {
    method: 'POST',
    headers: uiHeaders({ mutation: true }),
    body: `{"phoneNumber":"${DIRECT_PHONE}","phoneNumber":"+84911111111","purpose":"${DIRECT_PURPOSE}"}`,
  }));
  assert.equal(directHidden.status, 404, 'direct staging must remain hidden without its independent flag');
  process.env.CORTEX_LOCAL_CONCIERGE_DIRECT_CALL = '1';
  process.env.CORTEX_LOCAL_CONCIERGE_ENABLED = '0';
  const directRootDisabled = await directCallRoute.POST(new Request(`${ORIGIN}/api/local-concierge/direct-call?${ownerQuery()}`, {
    method: 'POST',
    headers: uiHeaders({ mutation: true }),
    body: JSON.stringify({ phoneNumber: DIRECT_PHONE, purpose: DIRECT_PURPOSE }),
  }));
  assert.equal(directRootDisabled.status, 404, 'the direct flag has no effect without the root Concierge opt-in');
  process.env.CORTEX_LOCAL_CONCIERGE_ENABLED = '1';
  process.env.CORTEX_LOCAL_CONCIERGE_UI = '0';
  const directUiDisabled = await directCallRoute.POST(new Request(`${ORIGIN}/api/local-concierge/direct-call?${ownerQuery()}`, {
    method: 'POST',
    headers: uiHeaders({ mutation: true }),
    body: JSON.stringify({ phoneNumber: DIRECT_PHONE, purpose: DIRECT_PURPOSE }),
  }));
  assert.equal(directUiDisabled.status, 404, 'direct staging needs the independent renderer UI opt-in too');
  process.env.CORTEX_LOCAL_CONCIERGE_UI = '1';
  process.env.CORTEX_LOCAL_CONCIERGE_DIRECT_CALL = '1';
  const directNoHeader = await directCallRoute.POST(new Request(`${ORIGIN}/api/local-concierge/direct-call?${ownerQuery()}`, {
    method: 'POST',
    headers: uiHeaders({ mutation: true, header: false }),
    body: JSON.stringify({ phoneNumber: DIRECT_PHONE, purpose: DIRECT_PURPOSE }),
  }));
  assert.equal(directNoHeader.status, 403, 'direct staging must authenticate the renderer before body parsing');
  const directNoOrigin = await directCallRoute.POST(new Request(`${ORIGIN}/api/local-concierge/direct-call?${ownerQuery()}`, {
    method: 'POST',
    headers: uiHeaders(),
    body: `{"phoneNumber":"${DIRECT_PHONE}","phoneNumber":"+84911111111","purpose":"${DIRECT_PURPOSE}"}`,
  }));
  assert.equal(directNoOrigin.status, 403, 'direct staging mutations require exact same-origin evidence before parsing JSON');
  const directOriginMismatch = await directCallRoute.POST(new Request(`${ORIGIN}/api/local-concierge/direct-call?${ownerQuery()}`, {
    method: 'POST',
    headers: uiHeaders({ mutation: true, origin: 'http://example.com:43124' }),
    body: JSON.stringify({ phoneNumber: DIRECT_PHONE, purpose: DIRECT_PURPOSE }),
  }));
  assert.equal(directOriginMismatch.status, 403);
  const directLoopbackOrigin = await directCallRoute.POST(new Request(`${ORIGIN}/api/local-concierge/direct-call?${ownerQuery()}`, {
    method: 'POST',
    headers: uiHeaders({ mutation: true, origin: 'http://localhost:43124' }),
    body: JSON.stringify({ phoneNumber: DIRECT_PHONE, purpose: DIRECT_PURPOSE }),
  }));
  assert.equal(directLoopbackOrigin.status, 200, 'mutation Origin aliases must remain compatible on the same loopback port');
  const directDuplicate = await directCallRoute.POST(new Request(`${ORIGIN}/api/local-concierge/direct-call?${ownerQuery()}`, {
    method: 'POST',
    headers: uiHeaders({ mutation: true }),
    body: `{"phoneNumber":"${DIRECT_PHONE}","phoneNumber":"+84911111111","purpose":"${DIRECT_PURPOSE}"}`,
  }));
  assert.equal(directDuplicate.status, 400, 'duplicate direct number keys must never select a target');
  const directExtra = await directCallRoute.POST(new Request(`${ORIGIN}/api/local-concierge/direct-call?${ownerQuery()}`, {
    method: 'POST',
    headers: uiHeaders({ mutation: true }),
    body: JSON.stringify({ phoneNumber: DIRECT_PHONE, purpose: DIRECT_PURPOSE, recipientLabel: 'Never accepted' }),
  }));
  assert.equal(directExtra.status, 400, 'the route does not accept a contact label or arbitrary metadata');
  const directMalformedNumber = await directCallRoute.POST(new Request(`${ORIGIN}/api/local-concierge/direct-call?${ownerQuery()}`, {
    method: 'POST',
    headers: uiHeaders({ mutation: true }),
    body: JSON.stringify({ phoneNumber: '0901234567', purpose: DIRECT_PURPOSE }),
  }));
  assert.equal(directMalformedNumber.status, 400, 'the renderer must not infer an international number');
  const malformedDirectError = JSON.stringify(await json(directMalformedNumber));
  assert.ok(!malformedDirectError.includes('0901234567'), 'direct validation errors must not reflect a supplied phone number');
  assert.ok(!malformedDirectError.includes(DIRECT_PURPOSE), 'direct validation errors must not reflect a supplied purpose');
  const directUnsafePurpose = await directCallRoute.POST(new Request(`${ORIGIN}/api/local-concierge/direct-call?${ownerQuery()}`, {
    method: 'POST',
    headers: uiHeaders({ mutation: true }),
    body: JSON.stringify({ phoneNumber: DIRECT_PHONE, purpose: 'Ask when they are home\nthen call again' }),
  }));
  assert.equal(directUnsafePurpose.status, 400, 'control characters are not valid direct-call purpose text');
  const directOversized = await directCallRoute.POST(new Request(`${ORIGIN}/api/local-concierge/direct-call?${ownerQuery()}`, {
    method: 'POST',
    headers: uiHeaders({ mutation: true }),
    body: JSON.stringify({ phoneNumber: DIRECT_PHONE, purpose: 'a'.repeat(17 * 1024) }),
  }));
  assert.equal(directOversized.status, 413, 'direct target input uses the same 16 KiB duplicate-key parser bound');

  const directCreated = await directCallRoute.POST(new Request(`${ORIGIN}/api/local-concierge/direct-call?${ownerQuery()}`, {
    method: 'POST',
    headers: uiHeaders({ mutation: true }),
    body: JSON.stringify({ phoneNumber: DIRECT_PHONE, purpose: DIRECT_PURPOSE }),
  }));
  assert.equal(directCreated.status, 200);
  const directCreatedBody = await json(directCreated);
  const directCreatedText = JSON.stringify(directCreatedBody);
  assert.ok(!directCreatedText.includes(DIRECT_PHONE), 'direct creation response must not expose the raw phone number');
  assert.ok(!directCreatedText.includes(DIRECT_PURPOSE), 'direct creation response must not expose the private purpose');
  assert.ok(!directCreatedText.includes(OWNER.sessionId), 'direct creation response must not expose owner session id');
  const directCampaign = directCreatedBody.campaign as {
    id?: unknown;
    targetKind?: unknown;
    status?: unknown;
    candidates?: Array<{ provider?: unknown; phoneMasked?: unknown }>;
    pendingCallAuthority?: unknown;
  };
  assert.equal(typeof directCampaign.id, 'string');
  assert.equal(directCampaign.targetKind, 'direct_number');
  assert.equal(directCampaign.status, 'candidates_ready', 'staging a number must not create authority or start a call');
  assert.equal(directCampaign.pendingCallAuthority, null, 'staging must not silently request or approve call authority');
  assert.equal(directCampaign.candidates?.length, 1);
  assert.equal(directCampaign.candidates?.[0]?.provider, 'direct_number');
  assert.notEqual(directCampaign.candidates?.[0]?.phoneMasked, DIRECT_PHONE);
  const directCampaignId = directCampaign.id as string;

  // The one exceptional exact-target read is owner-bound, renderer-only, and
  // no-store. It is intentionally distinct from every public campaign/event
  // response, which must remain masked even after this explicit review.
  const directReviewNoHeader = await directReviewRoute.GET(new Request(
    `${ORIGIN}/api/local-concierge/campaigns/${directCampaignId}/direct-review?${ownerQuery()}`,
    { headers: uiHeaders({ header: false }) },
  ), { params: Promise.resolve({ campaignId: directCampaignId }) });
  assert.equal(directReviewNoHeader.status, 403, 'exact direct review requires the renderer marker before target lookup');
  assert.ok(!JSON.stringify(await json(directReviewNoHeader)).includes(DIRECT_PHONE));

  const directReviewCrossOwner = await directReviewRoute.GET(new Request(
    `${ORIGIN}/api/local-concierge/campaigns/${directCampaignId}/direct-review?${ownerQuery({ provider: 'codex', sessionId: 'renderer-route-other' })}`,
    { headers: uiHeaders() },
  ), { params: Promise.resolve({ campaignId: directCampaignId }) });
  assert.equal(directReviewCrossOwner.status, 404, 'an unrelated renderer owner cannot read a staged direct target');
  const directReviewCrossOwnerText = JSON.stringify(await json(directReviewCrossOwner));
  assert.ok(!directReviewCrossOwnerText.includes(DIRECT_PHONE));
  assert.ok(!directReviewCrossOwnerText.includes(DIRECT_PURPOSE));

  process.env.CORTEX_LOCAL_CONCIERGE_DIRECT_CALL = '0';
  const directReviewDisabled = await directReviewRoute.GET(new Request(
    `${ORIGIN}/api/local-concierge/campaigns/${directCampaignId}/direct-review?${ownerQuery()}`,
    { headers: uiHeaders() },
  ), { params: Promise.resolve({ campaignId: directCampaignId }) });
  assert.equal(directReviewDisabled.status, 404, 'exact direct review stays hidden without the direct-number capability');
  assert.ok(!JSON.stringify(await json(directReviewDisabled)).includes(DIRECT_PHONE));
  process.env.CORTEX_LOCAL_CONCIERGE_DIRECT_CALL = '1';

  const directReview = await directReviewRoute.GET(new Request(
    `${ORIGIN}/api/local-concierge/campaigns/${directCampaignId}/direct-review?${ownerQuery()}`,
    { headers: uiHeaders() },
  ), { params: Promise.resolve({ campaignId: directCampaignId }) });
  assert.equal(directReview.status, 200);
  assert.equal(directReview.headers.get('cache-control'), 'no-store');
  assert.deepEqual((await json(directReview)).review, {
    phoneNumber: DIRECT_PHONE,
    purpose: DIRECT_PURPOSE,
  }, 'only the exact owner-bound review response may expose the raw direct target');

  // The final macOS handoff has stricter gates than number staging.  Both
  // gates are evaluated before the empty-body parser, so malicious duplicate
  // values cannot reach campaign lookup or the Electron host.
  const handoffFlagDisabled = await phoneHandoffRoute.POST(new Request(
    `${ORIGIN}/api/local-concierge/campaigns/${directCampaignId}/${phoneHandoffPath}?${ownerQuery()}`,
    {
      method: 'POST',
      headers: uiHeaders({ mutation: true }),
      body: '{"ignored":"first","ignored":"second"}',
    },
  ), { params: Promise.resolve({ campaignId: directCampaignId }) });
  assert.equal(handoffFlagDisabled.status, 404, 'Phone handoff must stay hidden before its distinct opt-in, before JSON parsing');
  assert.equal((await json(handoffFlagDisabled)).code, phoneHandoffDisabledCode);

  process.env.CORTEX_LOCAL_CONCIERGE_ASSISTED_DIAL = '1';
  process.env[phoneHandoffFlag] = '1';
  delete process.env.ELECTRON_LOCAL_CONCIERGE_HOST_URL;
  delete process.env.ELECTRON_LOCAL_CONCIERGE_HOST_TOKEN;
  const handoffNoDesktop = await phoneHandoffRoute.POST(new Request(
    `${ORIGIN}/api/local-concierge/campaigns/${directCampaignId}/${phoneHandoffPath}?${ownerQuery()}`,
    {
      method: 'POST',
      headers: uiHeaders({ mutation: true }),
      body: '{"ignored":"first","ignored":"second"}',
    },
  ), { params: Promise.resolve({ campaignId: directCampaignId }) });
  assert.equal(handoffNoDesktop.status, 503, 'Phone handoff must require the Electron-owned loopback host before JSON parsing');
  assert.equal((await json(handoffNoDesktop)).code, phoneHandoffUnavailableCode);
  // A URL/token alone cannot make the browser route proceed: the independent
  // Electron-to-Next sealing key must be present before it reads a body.
  process.env.ELECTRON_LOCAL_CONCIERGE_HOST_URL = 'http://127.0.0.1:43125/';
  process.env.ELECTRON_LOCAL_CONCIERGE_HOST_TOKEN = 'a'.repeat(43);
  delete process.env.ELECTRON_LOCAL_CONCIERGE_CAPABILITY_KEY;
  const handoffNoCapabilityKey = await phoneHandoffRoute.POST(new Request(
    `${ORIGIN}/api/local-concierge/campaigns/${directCampaignId}/${phoneHandoffPath}?${ownerQuery()}`,
    {
      method: 'POST',
      headers: uiHeaders({ mutation: true }),
      body: '{"ignored":"first","ignored":"second"}',
    },
  ), { params: Promise.resolve({ campaignId: directCampaignId }) });
  assert.equal(handoffNoCapabilityKey.status, 503, 'a missing private target-sealing key must reject before body parsing');
  assert.equal((await json(handoffNoCapabilityKey)).code, phoneHandoffUnavailableCode);
  // AI media has an additional independent feature gate even after every
  // direct-number/macOS/Electron prerequisite is present. The start route
  // derives an attempt server-side and accepts only exact `{}`.
  process.env.ELECTRON_LOCAL_CONCIERGE_CAPABILITY_KEY = Buffer.alloc(32, 61).toString('base64url');
  delete process.env.CORTEX_LOCAL_CONCIERGE_BUSINESS_CALL_REALTIME;
  const aiStartFlagDisabled = await startAiAfterCallConnectedRoute.POST(new Request(
    `${ORIGIN}/api/local-concierge/campaigns/${directCampaignId}/start-ai-after-call-connected?${ownerQuery()}`,
    {
      method: 'POST',
      headers: uiHeaders({ mutation: true }),
      body: '{"ignored":"first","ignored":"second"}',
    },
  ), { params: Promise.resolve({ campaignId: directCampaignId }) });
  assert.equal(aiStartFlagDisabled.status, 404, 'AI start must remain hidden before it parses a body without its distinct opt-in');
  assert.equal((await json(aiStartFlagDisabled)).code, 'local_concierge_business_realtime_not_enabled');
  process.env.CORTEX_LOCAL_CONCIERGE_BUSINESS_CALL_REALTIME = '1';
  const aiStartNoOrigin = await startAiAfterCallConnectedRoute.POST(new Request(
    `${ORIGIN}/api/local-concierge/campaigns/${directCampaignId}/start-ai-after-call-connected?${ownerQuery()}`,
    {
      method: 'POST',
      headers: uiHeaders(),
      body: '{"ignored":"first","ignored":"second"}',
    },
  ), { params: Promise.resolve({ campaignId: directCampaignId }) });
  assert.equal(aiStartNoOrigin.status, 403, 'AI start requires exact same-origin evidence before body parsing');
  const aiStartOriginMismatch = await startAiAfterCallConnectedRoute.POST(new Request(
    `${ORIGIN}/api/local-concierge/campaigns/${directCampaignId}/start-ai-after-call-connected?${ownerQuery()}`,
    {
      method: 'POST',
      headers: uiHeaders({ mutation: true, origin: 'http://example.com:43124' }),
      body: '{}',
    },
  ), { params: Promise.resolve({ campaignId: directCampaignId }) });
  assert.equal(aiStartOriginMismatch.status, 403);
  const aiStartDuplicate = await startAiAfterCallConnectedRoute.POST(new Request(
    `${ORIGIN}/api/local-concierge/campaigns/${directCampaignId}/start-ai-after-call-connected?${ownerQuery()}`,
    {
      method: 'POST',
      headers: uiHeaders({ mutation: true }),
      body: '{"ignored":"first","ignored":"second"}',
    },
  ), { params: Promise.resolve({ campaignId: directCampaignId }) });
  assert.equal(aiStartDuplicate.status, 400, 'AI start does not accept an attempt, device, or arbitrary JSON field');
  const aiTakeoverNoOrigin = await stopAiRoute.POST(new Request(
    `${ORIGIN}/api/local-concierge/campaigns/${directCampaignId}/stop-ai?${ownerQuery()}`,
    {
      method: 'POST',
      headers: uiHeaders(),
      body: '{"ignored":"first","ignored":"second"}',
    },
  ), { params: Promise.resolve({ campaignId: directCampaignId }) });
  assert.equal(aiTakeoverNoOrigin.status, 403, 'AI takeover retains the strict mutation Origin guard even if its start flag changes');
  const aiTakeoverDuplicate = await stopAiRoute.POST(new Request(
    `${ORIGIN}/api/local-concierge/campaigns/${directCampaignId}/stop-ai?${ownerQuery()}`,
    {
      method: 'POST',
      headers: uiHeaders({ mutation: true }),
      body: '{"ignored":"first","ignored":"second"}',
    },
  ), { params: Promise.resolve({ campaignId: directCampaignId }) });
  assert.equal(aiTakeoverDuplicate.status, 400, 'AI takeover accepts only exact empty JSON');
  delete process.env.ELECTRON_LOCAL_CONCIERGE_HOST_URL;
  delete process.env.ELECTRON_LOCAL_CONCIERGE_HOST_TOKEN;
  delete process.env.ELECTRON_LOCAL_CONCIERGE_CAPABILITY_KEY;
  delete process.env.CORTEX_LOCAL_CONCIERGE_BUSINESS_CALL_REALTIME;
  process.env.CORTEX_LOCAL_CONCIERGE_ASSISTED_DIAL = '0';
  process.env.CORTEX_LOCAL_CONCIERGE_MACOS_CONTINUITY_HANDOFF = '0';
  process.env.CORTEX_LOCAL_CONCIERGE_WINDOWS_PHONE_LINK_HANDOFF = '0';

  const runtime = runtimeModule.localConciergeRuntime();
  const created = runtime.coordinator.create({
    owner: OWNER,
    spec: schema.parseCampaignSpec(hotelSpec()),
    actualUserMessage: 'Please find a hotel. I will review an exact call proposal later.',
    turnId: 'renderer-route-create',
  });
  const campaignId = created.id;
  const stored = runtime.store.read(campaignId);
  assert.ok(stored);
  const now = new Date().toISOString();
  const seeded = runtime.store.write({
    ...stored!,
    status: 'candidates_ready',
    revision: stored!.revision + 1,
    candidateSetVersion: 1,
    candidates: [
      {
        id: 'renderer-candidate-001',
        provider: 'fixture',
        providerPlaceId: 'fixture-renderer-001',
        displayName: 'Renderer Verifier Hotel One',
        formattedAddress: 'District 3, Ho Chi Minh City',
        primaryType: 'hotel',
        businessStatus: 'operational',
        openingConfidence: 'unknown',
        websiteUrl: 'https://example.invalid/renderer-hotel-one',
        mapsUrl: 'https://maps.google.com/?cid=renderer-verifier-one',
        rating: 4.8,
        ratingCount: 15,
        priceLevel: 3,
        phoneMasked: '+84••••4567',
        phoneHash: 'f'.repeat(64),
        distanceMeters: 500,
        rankScore: 90,
        rankReasons: ['fixture'],
        attribution: places.FIXTURE_PLACES_ATTRIBUTION,
      },
      {
        id: 'renderer-candidate-002',
        provider: 'fixture',
        providerPlaceId: 'fixture-renderer-002',
        displayName: 'Renderer Verifier Hotel Two',
        formattedAddress: 'District 3, Ho Chi Minh City',
        primaryType: 'hotel',
        businessStatus: 'operational',
        openingConfidence: 'unknown',
        websiteUrl: 'https://example.invalid/renderer-hotel-two',
        mapsUrl: 'https://maps.google.com/?cid=renderer-verifier-two',
        rating: 4.7,
        ratingCount: 12,
        priceLevel: 3,
        phoneMasked: '+84••••5678',
        phoneHash: 'e'.repeat(64),
        distanceMeters: 700,
        rankScore: 88,
        rankReasons: ['fixture'],
        attribution: places.FIXTURE_PLACES_ATTRIBUTION,
      },
    ],
    attempts: [{
      id: 'renderer-attempt-001',
      campaignId,
      candidateId: 'renderer-candidate-001',
      phoneHash: 'f'.repeat(64),
      status: 'inconclusive',
      startedAt: now,
      endedAt: now,
      facts: [{ key: 'staff_name', value: 'Lan' }],
      summary: 'Lan could not confirm availability.',
      nativeOperationId: null,
      disposition: 'inconclusive',
    }],
    updatedAt: now,
  }, {
    type: 'campaign.renderer_fixture_seed',
    at: now,
    data: { candidate_count: 1 },
  });
  assert.equal(seeded.status, 'candidates_ready');
  const proposalSnapshot = runtime.coordinator.requestCallAuthority(OWNER, campaignId);
  const proposalId = proposalSnapshot.pendingCallAuthority?.id;
  assert.equal(typeof proposalId, 'string');

  const list = await campaignsRoute.GET(new Request(`${ORIGIN}/api/local-concierge/campaigns?${ownerQuery()}`, {
    headers: uiHeaders(),
  }));
  assert.equal(list.status, 200);
  const listText = JSON.stringify(await json(list));
  assert.ok(!listText.includes(RAW_PHONE), 'public campaign list must not expose a raw phone');
  assert.ok(!listText.includes(DIRECT_PHONE), 'public campaign list must not expose a staged direct phone');
  assert.ok(!listText.includes(DIRECT_PURPOSE), 'public campaign list must not expose a staged direct purpose');
  assert.ok(!listText.includes(OWNER.sessionId), 'public campaign list must not expose an owner session id');
  assert.ok(!listText.includes('Lan'), 'renderer campaign readback must omit attempt text or staff-name facts');

  const invalidOwnerGrammar = await campaignsRoute.GET(new Request(
    `${ORIGIN}/api/local-concierge/campaigns?${ownerQuery({ provider: 'codex', sessionId: 'owner@invalid' })}`,
    { headers: uiHeaders() },
  ));
  assert.equal(invalidOwnerGrammar.status, 400, 'renderer ownership grammar must match durable campaign state exactly');

  const crossOwner = await campaignRoute.GET(new Request(
    `${ORIGIN}/api/local-concierge/campaigns/${campaignId}?${ownerQuery({ provider: 'codex', sessionId: 'renderer-route-other' })}`,
    { headers: uiHeaders() },
  ), { params: Promise.resolve({ campaignId }) });
  assert.equal(crossOwner.status, 404, 'a renderer session cannot read a different owner campaign');

  // A direct target receives a proposal only after a separate exact click.
  // This route is unavailable for general business campaigns, and it repeats
  // the direct-number flag/loopback checks before parsing its body.
  const directProposalDisabled = await requestCallAuthorityRoute.POST(new Request(
    `${ORIGIN}/api/local-concierge/campaigns/${directCampaignId}/request-call-authority?${ownerQuery()}`,
    {
      method: 'POST',
      headers: uiHeaders({ mutation: true }),
      body: '{}',
    },
  ), { params: Promise.resolve({ campaignId: directCampaignId }) });
  assert.equal(directProposalDisabled.status, 200, 'a staged direct target can receive only an inert review proposal');
  const directProposalBody = await json(directProposalDisabled);
  const directProposalText = JSON.stringify(directProposalBody);
  assert.ok(!directProposalText.includes(DIRECT_PHONE));
  assert.ok(!directProposalText.includes(DIRECT_PURPOSE));
  const directProposal = (directProposalBody.campaign as { pendingCallAuthority?: { id?: unknown; status?: unknown } })?.pendingCallAuthority;
  assert.equal(directProposal?.status, 'pending');
  assert.equal(typeof directProposal?.id, 'string');
  const directReviewDuringProposal = await directReviewRoute.GET(new Request(
    `${ORIGIN}/api/local-concierge/campaigns/${directCampaignId}/direct-review?${ownerQuery()}`,
    { headers: uiHeaders() },
  ), { params: Promise.resolve({ campaignId: directCampaignId }) });
  assert.equal(directReviewDuringProposal.status, 200, 'the exact renderer review remains available while its inert proposal is pending');
  assert.deepEqual((await json(directReviewDuringProposal)).review, {
    phoneNumber: DIRECT_PHONE,
    purpose: DIRECT_PURPOSE,
  });
  const directPersisted = runtime.store.read(directCampaignId)!;
  const directPersistedText = JSON.stringify(directPersisted);
  assert.ok(!directPersistedText.includes(DIRECT_PHONE), 'the direct phone must not be written to durable campaign state');
  assert.ok(!directPersistedText.includes(DIRECT_PURPOSE), 'the direct purpose must not be written to durable campaign state');

  // Disabling the direct-number capability also hides its remaining approval
  // path. The generic business approval route must not become an alternate
  // way to activate a pre-existing direct proposal.
  process.env.CORTEX_LOCAL_CONCIERGE_DIRECT_CALL = '0';
  const directApproveDisabled = await approveRoute.POST(new Request(
    `${ORIGIN}/api/local-concierge/campaigns/${directCampaignId}/approve-call?${ownerQuery()}`,
    {
      method: 'POST',
      headers: uiHeaders({ mutation: true }),
      body: `{"proposalId":"${directProposal?.id}","proposalId":"other"}`,
    },
  ), { params: Promise.resolve({ campaignId: directCampaignId }) });
  assert.equal(directApproveDisabled.status, 404, 'the direct flag is checked before direct approval JSON is parsed');
  assert.equal(runtime.store.read(directCampaignId)?.pendingCallAuthority?.status, 'pending');
  process.env.CORTEX_LOCAL_CONCIERGE_DIRECT_CALL = '1';

  const directRequestNoOrigin = await requestCallAuthorityRoute.POST(new Request(
    `${ORIGIN}/api/local-concierge/campaigns/${directCampaignId}/request-call-authority?${ownerQuery()}`,
    {
      method: 'POST',
      headers: uiHeaders(),
      body: '{"ignored":"first","ignored":"second"}',
    },
  ), { params: Promise.resolve({ campaignId: directCampaignId }) });
  assert.equal(directRequestNoOrigin.status, 403, 'direct proposal route must authenticate before duplicate JSON parsing');
  const directRequestDuplicate = await requestCallAuthorityRoute.POST(new Request(
    `${ORIGIN}/api/local-concierge/campaigns/${directCampaignId}/request-call-authority?${ownerQuery()}`,
    {
      method: 'POST',
      headers: uiHeaders({ mutation: true }),
      body: '{"x":1,"x":2}',
    },
  ), { params: Promise.resolve({ campaignId: directCampaignId }) });
  assert.equal(directRequestDuplicate.status, 400);
  const businessRequestProposal = await requestCallAuthorityRoute.POST(new Request(
    `${ORIGIN}/api/local-concierge/campaigns/${campaignId}/request-call-authority?${ownerQuery()}`,
    {
      method: 'POST',
      headers: uiHeaders({ mutation: true }),
      body: '{}',
    },
  ), { params: Promise.resolve({ campaignId }) });
  assert.equal(businessRequestProposal.status, 400, 'the direct proposal route cannot broaden business campaign authority');

  const directEvents = await eventsRoute.GET(new Request(
    `${ORIGIN}/api/local-concierge/campaigns/${directCampaignId}/events?${ownerQuery()}&afterSequence=0`,
    { headers: uiHeaders() },
  ), { params: Promise.resolve({ campaignId: directCampaignId }) });
  assert.equal(directEvents.status, 200);
  const directEventsText = JSON.stringify(await json(directEvents));
  assert.ok(!directEventsText.includes(DIRECT_PHONE), 'direct event readback must not expose raw numbers');
  assert.ok(!directEventsText.includes(DIRECT_PURPOSE), 'direct event readback must not expose private purpose');

  // Mutations require an exact Origin before any duplicate-key body parsing.
  const noOrigin = await approveRoute.POST(new Request(`${ORIGIN}/api/local-concierge/campaigns/${campaignId}/approve-call?${ownerQuery()}`, {
    method: 'POST',
    headers: uiHeaders(),
    body: '{"proposalId":"first","proposalId":"second"}',
  }), { params: Promise.resolve({ campaignId }) });
  assert.equal(noOrigin.status, 403);
  const originMismatch = await approveRoute.POST(new Request(`${ORIGIN}/api/local-concierge/campaigns/${campaignId}/approve-call?${ownerQuery()}`, {
    method: 'POST',
      headers: uiHeaders({ mutation: true, origin: 'http://example.com:43124' }),
    body: JSON.stringify({ proposalId }),
  }), { params: Promise.resolve({ campaignId }) });
  assert.equal(originMismatch.status, 403, 'a cross-origin Origin cannot approve a campaign bound to this renderer');
  const oversized = await approveRoute.POST(new Request(`${ORIGIN}/api/local-concierge/campaigns/${campaignId}/approve-call?${ownerQuery()}`, {
    method: 'POST',
    headers: uiHeaders({ mutation: true }),
    body: JSON.stringify({ proposalId: 'a'.repeat(17 * 1024) }),
  }), { params: Promise.resolve({ campaignId }) });
  assert.equal(oversized.status, 413, 'renderer JSON must remain bounded before proposal processing');
  const duplicate = await approveRoute.POST(new Request(`${ORIGIN}/api/local-concierge/campaigns/${campaignId}/approve-call?${ownerQuery()}`, {
    method: 'POST',
    headers: uiHeaders({ mutation: true }),
    body: `{"proposalId":"${proposalId}","proposalId":"other"}`,
  }), { params: Promise.resolve({ campaignId }) });
  assert.equal(duplicate.status, 400, 'duplicate JSON keys must be rejected before an authority is minted');
  assert.equal(runtime.store.read(campaignId)?.pendingCallAuthority?.status, 'pending');

  const badProposal = await approveRoute.POST(new Request(`${ORIGIN}/api/local-concierge/campaigns/${campaignId}/approve-call?${ownerQuery()}`, {
    method: 'POST',
    headers: uiHeaders({ mutation: true }),
    body: JSON.stringify({ proposalId: '../not-a-proposal' }),
  }), { params: Promise.resolve({ campaignId }) });
  assert.equal(badProposal.status, 400);
  const overlongProposal = await approveRoute.POST(new Request(`${ORIGIN}/api/local-concierge/campaigns/${campaignId}/approve-call?${ownerQuery()}`, {
    method: 'POST',
    headers: uiHeaders({ mutation: true }),
    body: JSON.stringify({ proposalId: 'a'.repeat(129) }),
  }), { params: Promise.resolve({ campaignId }) });
  assert.equal(overlongProposal.status, 400);
  assert.equal(runtime.store.read(campaignId)?.pendingCallAuthority?.status, 'pending');

  const approved = await approveRoute.POST(new Request(`${ORIGIN}/api/local-concierge/campaigns/${campaignId}/approve-call?${ownerQuery()}`, {
    method: 'POST',
    headers: uiHeaders({ mutation: true }),
    body: JSON.stringify({ proposalId }),
  }), { params: Promise.resolve({ campaignId }) });
  assert.equal(approved.status, 200);
  const approvedBody = await json(approved);
  assert.equal((approvedBody.campaign as { callAuthority?: { status?: unknown } }).callAuthority?.status, 'active');
  const persistedApproval = runtime.store.read(campaignId)!;
  assert.equal(persistedApproval.pendingCallAuthority?.status, 'approved');
  assert.ok(persistedApproval.pendingCallAuthority?.approvalEvidenceDigest, 'the click proof must persist only as an opaque digest');
  assert.equal(
    persistedApproval.callAuthority?.intentEvidenceDigest,
    persistedApproval.pendingCallAuthority?.approvalEvidenceDigest,
    'the authority must be linked to the same exact renderer-click evidence',
  );
  assert.notEqual(
    persistedApproval.callAuthority?.intentEvidenceDigest,
    persistedApproval.intentEvidence.messageDigest,
    'renderer approval must not reuse or forge model/user-turn text evidence',
  );

  const events = await eventsRoute.GET(new Request(
    `${ORIGIN}/api/local-concierge/campaigns/${campaignId}/events?${ownerQuery()}&afterSequence=0`,
    { headers: uiHeaders() },
  ), { params: Promise.resolve({ campaignId }) });
  assert.equal(events.status, 200);
  const eventsText = JSON.stringify(await json(events));
  assert.ok(!eventsText.includes(RAW_PHONE), 'event readback must not expose a raw phone');
  assert.ok(!eventsText.includes(OWNER.sessionId), 'event readback must not expose an owner session id');
  assert.ok(eventsText.includes('renderer_exact_proposal_click'), 'event audit record must state the trusted approval provenance');

  // The only renderer mutation left after approval is Stop. There is no route
  // that starts a campaign or a physical dial operation.
  const stopped = await stopRoute.POST(new Request(`${ORIGIN}/api/local-concierge/campaigns/${campaignId}/stop?${ownerQuery()}`, {
    method: 'POST',
    headers: uiHeaders({ mutation: true }),
    body: '{}',
  }), { params: Promise.resolve({ campaignId }) });
  assert.equal(stopped.status, 200);
  const stoppedBody = await json(stopped);
  assert.equal((stoppedBody.campaign as { status?: unknown }).status, 'stopped');
  assert.equal(runtime.store.read(campaignId)?.status, 'stopped');

  // Search is distinct from any authority/dial action. This campaign is no
  // longer searchable, so a well-formed request is rejected without external
  // discovery or state restart.
  const search = await searchRoute.POST(new Request(`${ORIGIN}/api/local-concierge/campaigns/${campaignId}/search?${ownerQuery()}`, {
    method: 'POST',
    headers: uiHeaders({ mutation: true }),
    body: '{}',
  }), { params: Promise.resolve({ campaignId }) });
  assert.equal(search.status, 409);

  console.log('PASS: Local Concierge renderer routes require exact loopback renderer intent, preserve owner/privacy boundaries, and mint only exact click-bound inert call authority.');
} finally {
  for (const [key, value] of Object.entries(previous)) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
  fs.rmSync(root, { recursive: true, force: true });
}
