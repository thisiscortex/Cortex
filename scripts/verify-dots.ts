import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

/**
 * ChatGPT Dots without the network: chatgpt.com is replaced by an in-memory
 * room, and the real watcher + notification feed run against it.
 */
const OWNER = 'user-owner000000000000000000';
const DOT_USER = 'dot-member';
const DOT_ID = '11111111-2222-3333-4444-555555555555~abcd';
const ROOM = 'a'.repeat(32);
let messages: Array<Record<string, unknown>> = [];
let dotsResponse: unknown;
let failNext: Error | null = null;
const posts: unknown[] = [];
const reads: Array<{ path: string; body: unknown }> = [];

class FakeCodexApiError extends Error {
  constructor(message: string, readonly status?: number) { super(message); }
}

const msg = (id: string, sender: string, text: string, createdAt: string, requestId: string | null = null) =>
  ({ id, account_user_id: sender, role: 'user', content: { text, attachments: [] }, created_at: createdAt, request_id: requestId, deleted_at: null });

// bun:test is not in the project's type roots; this verifier only runs under bun.
const { mock } = (await import(String('bun:test'))) as { mock: { module: (id: string, factory: () => unknown) => void } };

mock.module('@/lib/codex-web', () => ({
  CodexApiError: FakeCodexApiError,
  codexGet: async (path: string) => {
    if (failNext) { const error = failNext; failNext = null; throw error; }
    if (path === '/backend-api/cloud-aeons') return dotsResponse;
    if (path.startsWith(`/backend-api/messaging/rooms/${ROOM}/messages`)) {
      const before = new URL(`http://x${path}`).searchParams.get('before');
      const list = before ? messages.filter((m) => String(m.created_at) < String(messages.find((x) => x.id === before)?.created_at)) : messages;
      return { items: list.slice(-30), next_cursor: null, prev_cursor: null };
    }
    throw new Error(`unexpected GET ${path}`);
  },
  codexPost: async (path: string, body: { content: { text: string }; request_id: string }) => {
    if (path.endsWith('/read')) { reads.push({ path, body }); return {}; }
    posts.push({ path, body });
    const created = msg(`m-sent-${posts.length}`, OWNER, body.content.text, new Date().toISOString(), body.request_id);
    messages.push(created);
    return created;
  },
}));

const { fetchDots, fetchDotMessages, isDotsId } = await import('@/lib/dots/api');
const watcher = await import('@/lib/dots/watcher');
const { readSessionNotifications } = await import('@/lib/session-completion-feed');

const dotItem = (overrides: Record<string, unknown> = {}) => ({
  id: DOT_ID, display_name: 'Orbit', avatar_url: 'https://sdmntpr.oaiusercontent.com/files/x/raw?sig=1', color: 'gray',
  messaging_room_id: ROOM, status: 'active', is_primary: true, is_paused: false, owner_account_user_id: OWNER, ...overrides,
});

async function main() {
  const [bubbleSource, dockSource, sideChatSource] = await Promise.all([
    readFile(new URL('../components/dots/DotsBubble.tsx', import.meta.url), 'utf8'),
    readFile(new URL('../components/dots/DotsDock.tsx', import.meta.url), 'utf8'),
    readFile(new URL('../components/SideChatLauncher.tsx', import.meta.url), 'utf8'),
  ]);
  assert.ok(bubbleSource.includes('onContextMenu={openMenu}'), 'the dot bubble exposes its context menu');
  assert.ok(bubbleSource.includes("t('hideBubble')"), 'the dot bubble context menu exposes Hide GPT Dot');
  assert.ok(bubbleSource.includes('role="menuitem"'), 'the dot participates in the side-chat menu');
  assert.ok(sideChatSource.includes('<DotsBubble'), 'the dot renders inside the side-chat launcher');
  assert.ok(dockSource.includes('onHide: () => setShowBubble(false)'), 'Hide GPT Dot persists through the shared preference');

  // Parsing: tilde ids are real; foreign avatar hosts and inactive dots are dropped.
  assert.ok(isDotsId(DOT_ID), 'dot ids carry "~"');
  dotsResponse = { items: [dotItem({ avatar_url: 'https://evil.example/x.png' }), dotItem({ id: 'other', status: 'deleted' }), { nope: 1 }] };
  const parsed = await fetchDots();
  assert.equal(parsed.length, 1);
  assert.equal(parsed[0].summary.avatarUrl, null, 'only oaiusercontent.com avatars pass');

  // First read is a baseline: existing history never notifies.
  dotsResponse = { items: [dotItem()] };
  messages = [msg('m1', OWNER, 'hello', '2026-12-01T10:00:00Z'), msg('m2', DOT_USER, 'hi there', '2026-12-01T10:00:05Z')];
  const before = readSessionNotifications(null).latestSeq;
  const first = await watcher.readDotsSnapshot({ waitForFirst: true });
  assert.equal(first.availability, 'ready');
  assert.deepEqual(first.threads[0].messages.map((m) => m.fromDot), [false, true], 'the dot is whoever is not the owner');
  assert.equal(readSessionNotifications(before).events.length, 0, 'history is a baseline');

  // A new dot reply notifies exactly once, with the dot as its target.
  messages.push(msg('m3', DOT_USER, 'Your Codex task finished.\n\nDetails…', '2026-12-01T10:01:00Z'));
  await watcher.refreshDotsNow();
  await watcher.refreshDotsNow();
  const events = readSessionNotifications(before).events;
  assert.equal(events.length, 1, 'one notification per reply');
  assert.equal(events[0].kind, 'dot_message');
  assert.deepEqual(events[0].activation, { type: 'dot', dotId: DOT_ID });
  assert.equal(events[0].label, 'Orbit');
  assert.equal(events[0].body, 'Your Codex task finished.');

  // While the panel is open, replies stay out of notifications.
  watcher.markDotViewing(DOT_ID);
  messages.push(msg('m4', DOT_USER, 'seen live', '2026-12-01T10:02:00Z'));
  await watcher.refreshDotsNow();
  assert.equal(readSessionNotifications(before).events.length, 1, 'an open panel suppresses its dot');

  // Sending: stable request id, awaiting until the dot answers.
  const requestId = '0b6f1d2e-3c4a-4b5c-8d9e-0f1a2b3c4d5e';
  const sent = await watcher.sendDotMessage(DOT_ID, '  ping  ', requestId);
  assert.equal(sent.requestId, requestId);
  assert.deepEqual((posts[0] as { body: unknown }).body, { content: { text: 'ping' }, request_id: requestId });
  assert.equal((await watcher.readDotsSnapshot()).threads[0].awaitingReply, true);
  messages.push(msg('m5', DOT_USER, 'pong', new Date(Date.now() + 1000).toISOString()));
  await watcher.refreshDotsNow();
  const afterReply = await watcher.readDotsSnapshot();
  assert.equal(afterReply.threads[0].awaitingReply, false, 'a reply ends the wait');
  assert.equal(afterReply.threads[0].messages.filter((m) => m.requestId === requestId).length, 1, 'one copy of a sent message');
  await assert.rejects(watcher.sendDotMessage('missing', 'x', requestId), /not available/);

  // Read sync: an open panel moves the account's read mark once per new message.
  const readMark = reads.at(-1);
  assert.ok(readMark, 'viewing posts a read mark');
  assert.equal(readMark!.path, `/backend-api/messaging/rooms/${ROOM}/read`);
  const newestAt = afterReply.threads[0].messages.at(-1)!.createdAt;
  assert.deepEqual(readMark!.body, { last_read_at: newestAt });
  const readCount = reads.length;
  await watcher.refreshDotsNow();
  assert.equal(reads.length, readCount, 'no repeat write for the same message');
  assert.equal((await watcher.readDotsSnapshot()).threads[0].lastReadAt, newestAt);

  // Browser activity: shown as a card, "running" while it runs, one notification when it ends.
  const viewer = (globalThis as Record<symbol, { viewerUntil: Map<string, number> }>)[Symbol.for('cortex.dotsWatcher')].viewerUntil;
  viewer.clear();
  const sinceActivity = readSessionNotifications(null).latestSeq;
  const activityAt = new Date(Date.now() + 2000).toISOString();
  const activity = (status: string) => ({
    ...msg('m-act', DOT_USER, '', activityAt),
    message_metadata: { browser_activity: { activity_title: 'Checking flight prices', status, completion_summary: status === 'completed' ? 'Found 3 options' : null, preview_only: false } },
  });
  messages.push(activity('in_progress'));
  await watcher.refreshDotsNow();
  let snap = await watcher.readDotsSnapshot();
  assert.equal(snap.threads[0].runningActivity, 'Checking flight prices');
  assert.equal(snap.threads[0].messages.at(-1)!.activity?.status, 'running');
  assert.equal(readSessionNotifications(sinceActivity).events.length, 0, 'a running task does not notify yet');
  messages[messages.length - 1] = activity('completed');
  await watcher.refreshDotsNow();
  await watcher.refreshDotsNow();
  snap = await watcher.readDotsSnapshot();
  assert.equal(snap.threads[0].runningActivity, null);
  assert.deepEqual(snap.threads[0].messages.at(-1)!.activity, { title: 'Checking flight prices', status: 'done', summary: 'Found 3 options' });
  const activityEvents = readSessionNotifications(sinceActivity).events;
  assert.equal(activityEvents.length, 1, 'one notification when the task ends');
  assert.equal(activityEvents[0].body, 'Checking flight prices — Found 3 options');

  // Links: kept on text-less messages, unsafe URLs dropped; empty placeholders still dropped.
  messages.push(
    { ...msg('m-link', OWNER, '', new Date(Date.now() + 3000).toISOString()), content: { text: '', attachments: [
      { attachment_id: 'a1', type: 'link', url: 'https://example.com/a', title: 'Example', description: null, thumbnail_url: 'http://insecure.example/t.png' },
      { attachment_id: 'a2', type: 'link', url: 'javascript:alert(1)', title: 'bad' },
    ] } },
    msg('m-empty', DOT_USER, '   ', new Date(Date.now() + 4000).toISOString()),
  );
  const page = await fetchDotMessages(ROOM, OWNER);
  const linked = page.find((m) => m.id === 'm-link');
  assert.deepEqual(linked?.links, [{ url: 'https://example.com/a', title: 'Example', description: null, thumbnailUrl: null }]);
  assert.ok(!page.some((m) => m.id === 'm-empty'), 'empty placeholders are dropped');

  // The dot list carries the room's read mark (a read on the phone).
  dotsResponse = { items: [dotItem({ messaging_room_preview: { last_read_at: '2099-01-01T00:00:00.000000Z' } })] };
  const [withMark] = await fetchDots();
  assert.equal(withMark.lastReadAt, '2099-01-01T00:00:00.000000Z');
  dotsResponse = { items: [dotItem({ messaging_room_preview: { last_read_at: 'not a time' } })] };
  assert.equal((await fetchDots())[0].lastReadAt, null);

  // A refused login turns into signed_out instead of an error banner.
  failNext = new FakeCodexApiError('HTTP 401: token rejected', 401);
  dotsResponse = { items: [dotItem()] };
  (globalThis as Record<symbol, { dotsFetchedAt: number }>)[Symbol.for('cortex.dotsWatcher')].dotsFetchedAt = 0;
  await watcher.refreshDotsNow();
  const signedOut = await watcher.readDotsSnapshot();
  assert.equal(signedOut.availability, 'signed_out');
  assert.equal(signedOut.error, null);

  console.log('verify-dots: PASS');
  process.exit(0);
}

void main().catch((error) => { console.error('verify-dots: FAIL', error); process.exit(1); });
