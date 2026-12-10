import assert from 'node:assert/strict';
import { POST } from '../app/api/session/[slug]/[sessionId]/feedback/route';
import {
  MAX_FEEDBACK_TRANSCRIPT_CHARS,
  clampTranscript,
  feedbackEndpoint,
} from '../lib/session-feedback/send-feedback';
import en from '../messages/en.json';
import vi from '../messages/vi.json';
import fr from '../messages/fr.json';

type Sent = { url: string; body: Record<string, unknown> };
const sent: Sent[] = [];
const realFetch = globalThis.fetch;
let hosted: () => Response = () => Response.json({ ok: true, transcriptAttached: false });
globalThis.fetch = (async (url: string, init?: RequestInit) => {
  sent.push({ url: String(url), body: JSON.parse(String(init?.body)) });
  return hosted();
}) as typeof fetch;

const params = { params: Promise.resolve({ slug: 'demo-project', sessionId: 'abc-123' }) };
function post(body: unknown, headers: Record<string, string> = { 'x-cortex-feedback': '1' }) {
  return POST(new Request('http://127.0.0.1:3100/api/session/demo-project/abc-123/feedback', {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...headers },
    body: JSON.stringify(body),
  }), params);
}

try {
  delete process.env.CORTEX_FEEDBACK_URL;
  delete process.env.SHOP_WEBSITE_URL;
  assert.equal(feedbackEndpoint(), 'https://www.thisiscortex.com/api/feedback');

  // Transcript clamp keeps the tail and stays under the hosted limit.
  const long = 'x'.repeat(MAX_FEEDBACK_TRANSCRIPT_CHARS) + 'TAIL';
  const clamped = clampTranscript(long);
  assert.ok(clamped.endsWith('TAIL'));
  assert.ok(clamped.length < 500_000);
  assert.equal(clampTranscript('short'), 'short');

  // Guards: intent header, provider, description.
  assert.equal((await post({ provider: 'claude', description: 'x', includeTranscript: false }, {})).status, 403);
  assert.equal((await post({ provider: 'nope', description: 'x', includeTranscript: false })).status, 400);
  assert.equal((await post({ provider: 'claude', description: '   ', includeTranscript: false })).status, 400);
  assert.equal((await post({ provider: 'claude', description: 'x'.repeat(5_001), includeTranscript: false })).status, 413);
  assert.equal(sent.length, 0, 'nothing leaves the machine on invalid input');

  // Happy path without a transcript.
  let response = await post({ provider: 'claude', description: '  Send hangs  ', includeTranscript: false });
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { ok: true, transcriptAttached: false });
  assert.equal(sent.length, 1);
  assert.equal(sent[0].url, 'https://www.thisiscortex.com/api/feedback');
  assert.equal(sent[0].body.description, 'Send hangs');
  assert.equal(sent[0].body.transcript, undefined);
  assert.equal(sent[0].body.sessionId, 'claude:abc-123');
  assert.equal(typeof sent[0].body.app, 'string');
  assert.equal(typeof sent[0].body.appVersion, 'string');
  assert.match(String(sent[0].body.platform), /^[a-z0-9]+-[a-z0-9]+ /);

  // A missing session surfaces as a local error and sends nothing.
  sent.length = 0;
  response = await post({ provider: 'claude', description: 'x', includeTranscript: true });
  assert.equal(response.status, 500);
  assert.equal((await response.json()).code, 'transcript_unavailable');
  assert.equal(sent.length, 0);

  // Hosted errors map to readable messages.
  hosted = () => Response.json({ ok: false, error: 'rate_limited' }, { status: 429 });
  response = await post({ provider: 'claude', description: 'x', includeTranscript: false });
  assert.equal(response.status, 429);
  assert.match((await response.json()).error, /Wait a minute/);
  hosted = () => Response.json({ ok: false, error: 'server_misconfigured' }, { status: 503 });
  assert.equal((await post({ provider: 'claude', description: 'x', includeTranscript: false })).status, 502);
  hosted = () => { throw new TypeError('fetch failed'); };
  response = await post({ provider: 'claude', description: 'x', includeTranscript: false });
  assert.equal(response.status, 502);
  assert.equal((await response.json()).code, 'feedback_unreachable');

  // Every locale carries the same dialog strings.
  const keys = (bundle: Record<string, unknown>) => Object.keys(bundle.sessionFeedback as object).sort();
  assert.deepEqual(keys(vi), keys(en));
  assert.deepEqual(keys(fr), keys(en));

  console.log('session feedback: ok');
} finally {
  globalThis.fetch = realFetch;
}
