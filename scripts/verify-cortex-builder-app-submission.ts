// Verifier for "Submit to the Cortex App Store" (lib/builder/app-submission.ts
// and app/api/builder/submission): validation, download links limited to the
// published release repository, the payload sent to thisiscortex, the local
// pending record, hosted errors, and that only a release-studio click may submit.
//
// Hermetic: thisiscortex is a fetch stub and Builder state lives in a temp dir.

import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { assertPrivateState } from '../lib/private-state';

const stateDir = fs.mkdtempSync(path.join(os.tmpdir(), 'cortex-builder-submission-state-'));
process.env.CORTEX_BUILDER_STATE_DIR = stateDir;
const projectDir = fs.mkdtempSync(path.join(os.tmpdir(), 'cortex-builder-submission-project-'));
process.env.CORTEX_PROJECT_DIR = projectDir;
// The route's install gate reads settings.json (see verify-cortex-builder-appstore.ts).
fs.writeFileSync(path.join(projectDir, 'settings.json'), JSON.stringify({ installedProducts: { 'cortex-builder': true } }));
process.env.CORTEX_APP_SUBMISSIONS_URL = 'https://hosted.test/api/app-submissions';

const REPO = 'octocat/cortex-releases';
const sent: any[] = [];
let hosted: { status: number; body: unknown } = { status: 200, body: { ok: true, id: 'sub_20261125_abcd1234', status: 'pending' } };
let statusReply: { status: number; body: unknown } = { status: 200, body: { ok: true, status: 'approved', notes: 'Nice app' } };
const statusCalls: string[] = [];
globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
  if (String(input).startsWith('https://hosted.test/api/app-submissions?id=')) {
    statusCalls.push(String(input));
    if (statusReply.status === 0) throw new Error('offline');
    return new Response(JSON.stringify(statusReply.body), { status: statusReply.status });
  }
  assert.equal(String(input), 'https://hosted.test/api/app-submissions');
  sent.push(JSON.parse(String(init?.body)));
  return new Response(JSON.stringify(hosted.body), { status: hosted.status });
}) as typeof fetch;

const { parseSubmission, parsePrice, checkDownloadUrl, submitApp, lastSubmission, refreshSubmission, SubmissionError, SUBMISSIONS_FILE } = await import('../lib/builder/app-submission');
const { builderState, targetRecord } = await import('../lib/builder/store');

const form = {
  appName: '  Cortex Plus ',
  description: 'An AI workspace for building and shipping apps.',
  free: true,
  priceUsd: null,
  macDownloadUrl: `https://github.com/${REPO}/releases/latest/download/Cortex-Installer.dmg`,
  windowsDownloadUrl: '',
  contactEmail: 'Dev@Example.com',
};
const rejects = (patch: Record<string, unknown>, pattern: RegExp) =>
  assert.throws(() => parseSubmission({ ...form, ...patch }, REPO), (error: unknown) => error instanceof SubmissionError && pattern.test(error.message));

// Validation.
const parsed = parseSubmission(form, REPO);
assert.equal(parsed.appName, 'Cortex Plus');
assert.equal(parsed.contactEmail, 'dev@example.com');
assert.equal(parsed.priceUsd, null);
assert.equal(parsed.windowsDownloadUrl, null);
rejects({ appName: '' }, /App name is required/);
rejects({ description: 'too short' }, /at least 20/);
rejects({ contactEmail: 'nope' }, /not a valid address/);
rejects({ macDownloadUrl: 'http://github.com/octocat/cortex-releases/releases/x.dmg' }, /download link from github.com/);
rejects({ macDownloadUrl: 'https://github.com/someone/else/releases/x.dmg' }, /download link from github.com/);
rejects({ macDownloadUrl: 'https://evil.example/octocat/cortex-releases/releases/x' }, /download link from github.com/);
rejects({ macDownloadUrl: '' }, /at least one installer/);
rejects({ free: false, priceUsd: '0.10' }, /Price must be/);
assert.equal(parsePrice('9.999'), 10);
assert.equal(parsePrice(''), null);
assert.equal(checkDownloadUrl(`https://github.com/${REPO.toUpperCase()}/releases/tag/v1`, REPO, 'x')?.includes('/releases/tag/v1'), true, 'owner case does not matter');
assert.equal(parseSubmission({ ...form, free: false, priceUsd: '4.99' }, REPO).priceUsd, 4.99);

// Nothing published yet.
await assert.rejects(submitApp('cortex', form), /Publish a release before submitting/);
assert.equal(sent.length, 0);

targetRecord('cortex').lastPublished = { repo: REPO, tag: 'v0.0.7', at: Date.now() };
builderState().auth = { kind: 'pat', accessToken: 'ghp_stub', user: { login: 'octocat', name: 'Octo' } };

// Success: payload, local record, file mode.
const submission = await submitApp('cortex', { ...form, free: false, priceUsd: '9.99' });
assert.equal(submission.id, 'sub_20261125_abcd1234');
assert.equal(submission.status, 'pending');
assert.equal(submission.tag, 'v0.0.7');
assert.equal(sent.length, 1);
assert.deepEqual(Object.keys(sent[0]).sort(), [
  'appName', 'contactEmail', 'cortexVersion', 'description', 'githubLogin', 'macDownloadUrl',
  'priceUsd', 'releaseRepo', 'replacesId', 'tag', 'targetId', 'windowsDownloadUrl',
]);
assert.equal(sent[0].replacesId, null, 'a first submission replaces nothing');
assert.equal(sent[0].priceUsd, 9.99);
assert.equal(sent[0].githubLogin, 'octocat');
assert.equal(sent[0].releaseRepo, REPO);
assert.ok(!JSON.stringify(sent[0]).includes('ghp_stub'), 'no token leaves the machine');
assert.equal(lastSubmission('cortex')?.id, submission.id);
assert.equal(lastSubmission('callbot'), null);
assertPrivateState(SUBMISSIONS_FILE, 'file');

// Hosted errors keep the last good record.
hosted = { status: 429, body: { ok: false, error: 'rate_limited' } };
await assert.rejects(submitApp('cortex', form), /Too many submissions/);
hosted = { status: 502, body: { ok: false, error: 'sheet_unreachable' } };
await assert.rejects(submitApp('cortex', form), /could not be saved/);
hosted = { status: 200, body: 'not json' };
await assert.rejects(submitApp('cortex', form), /not accepted/);
assert.equal(lastSubmission('cortex')?.id, submission.id);

// Route: only a click in the release studio may submit.
hosted = { status: 200, body: { ok: true, id: 'sub_20261125_ffff0000' } };
const route = await import('../app/api/builder/submission/route');
const headers = (ui: boolean) => ({
  host: '127.0.0.1:3100',
  'content-type': 'application/json',
  ...(ui ? { 'x-cortex-builder-ui': '1', 'sec-fetch-site': 'same-origin' } : {}),
});
let res = await route.POST(new Request('http://127.0.0.1:3100/api/builder/submission', { method: 'POST', headers: headers(false), body: JSON.stringify({ targetId: 'cortex', ...form }) }));
assert.equal(res.status, 403, 'agents and other pages cannot submit');
res = await route.POST(new Request('http://127.0.0.1:3100/api/builder/submission', { method: 'POST', headers: headers(true), body: JSON.stringify({ targetId: 'cortex', ...form, extra: 1 }) }));
assert.equal(res.status, 400, 'unexpected field');
res = await route.POST(new Request('http://127.0.0.1:3100/api/builder/submission', { method: 'POST', headers: headers(true), body: JSON.stringify({ targetId: 'cortex', ...form }) }));
assert.equal(res.status, 200, await res.clone().text());
assert.equal((await res.json()).submission.id, 'sub_20261125_ffff0000');
assert.equal(sent.at(-1).replacesId, submission.id, 'a resubmit names the submission it replaces');
res = await route.GET(new Request('http://127.0.0.1:3100/api/builder/submission?targetId=cortex'));
assert.equal((await res.json()).submission.id, 'sub_20261125_ffff0000');
assert.equal(sent.at(-1).replacesId, submission.id, 'a resubmit names the submission it replaces');
// Review status: fresh records are not re-read; refresh=1 and stale ones are.
const ID2 = 'sub_20261125_ffff0000';
assert.equal(statusCalls.length, 0, 'a just-sent submission is not re-read');
res = await route.GET(new Request('http://127.0.0.1:3100/api/builder/submission?targetId=cortex&refresh=1'));
let got = (await res.json()).submission;
assert.equal(got.status, 'approved');
assert.equal(got.reviewNotes, 'Nice app');
assert.equal(statusCalls.at(-1), `https://hosted.test/api/app-submissions?id=${ID2}`);
assert.equal(lastSubmission('cortex')?.status, 'approved', 'status is saved locally');
const before = statusCalls.length;
await refreshSubmission('cortex');
assert.equal(statusCalls.length, before, 'at most one read a minute');
statusReply = { status: 200, body: { ok: true, status: 'rejected', notes: 'Add screenshots' } };
got = await refreshSubmission('cortex', { force: true });
assert.equal(got?.status, 'rejected');
statusReply = { status: 200, body: { ok: true, status: 'weird' } };
assert.equal((await refreshSubmission('cortex', { force: true }))?.status, 'pending', 'unknown status reads as pending');
statusReply = { status: 502, body: { ok: false, error: 'sheet_unreachable' } };
assert.equal((await refreshSubmission('cortex', { force: true }))?.status, 'pending', 'a failed read keeps the last status');
statusReply = { status: 0, body: null };
assert.equal((await refreshSubmission('cortex', { force: true }))?.id, ID2, 'offline keeps the record');
assert.equal(await refreshSubmission('callbot', { force: true }), null);

res = await route.GET(new Request('http://127.0.0.1:3100/api/builder/submission?targetId=nope'));
assert.equal(res.status, 400);

fs.rmSync(stateDir, { recursive: true, force: true });
fs.rmSync(projectDir, { recursive: true, force: true });
console.log('cortex-builder app submission: ok');
