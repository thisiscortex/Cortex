import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';

const root = process.cwd();
const temporary = fs.mkdtempSync(path.join(os.tmpdir(), 'cortex-skool-mcp-'));
const workspace = path.join(temporary, 'skool-social');
const projectDir = path.join(temporary, 'project');
fs.mkdirSync(projectDir, { recursive: true });
fs.writeFileSync(path.join(projectDir, 'settings.json'), JSON.stringify({ installedProducts: { 'skool-social': true } }), { mode: 0o600 });

const pages: Record<string, unknown[]> = {
  '1': [
    member('u1', 'Jane', 'Doe', { bio: 'Automation agency owner in Austin', location: 'Austin, Texas', linkLinkedin: 'https://www.linkedin.com/in/jane-doe/?trk=test' }),
    member('u2', 'Bob', 'Smith', { bio: 'I build no-code workflows for retailers', location: 'Chicago' }),
  ],
  '2': [
    member('u3', 'Ana', 'Jones', { bio: 'Facebook ads and ecommerce', location: 'New York', linkFacebook: 'https://www.facebook.com/ana.jones/?ref=bookmarks' }),
    member('u4', 'Lee', 'Ray', { bio: 'LinkedIn marketing consultant', location: 'London', linkLinkedin: 'https://linkedin.com/in/lee-ray' }),
  ],
};

const harvestPages: Record<string, unknown[]> = {
  '1': [
    {
      post: {
        id: 'harvest-post-1',
        user: member('u5', 'Feed', 'Author', { bio: 'I share practical automations', location: 'Denver' }),
        // Engagement counts live in metadata, exactly as Skool serves them.
        // A fixture with top-level counts hid a bug where every count read 0
        // and no liker/commenter walk was ever queued.
        metadata: {
          upvotes: 2,
          comments: 1,
          poll: { id: 'poll-1' },
          pollData: JSON.stringify({
            option_index: -1,
            entries: [{ count: 2, text: 'First option', users: JSON.stringify([member('u6', 'Preview', 'Voter', { bio: 'Poll preview voter' })]) }],
          }),
          contributors: [{ id: 'u7', name: 'thin-contributor', firstName: 'Thin', lastName: 'Contributor' }],
        },
      },
    },
  ],
  '2': [
    {
      post: {
        id: 'harvest-post-2',
        user: member('u15', 'Second', 'Author', { bio: 'Second feed page', linkYoutube: 'https://www.youtube.com/@second-author' }),
        metadata: { upvotes: 0, comments: 0, contributors: [] },
      },
    },
  ],
};

let fixtureStatusOverride: number | null = null;
let fixtureMyLevel = 1;
let fixtureBlockedUserIds: string[] = [];
let fixtureOverlappingMemberPage = false;
let fixturePollOptionIndex = -1;
// Default off so the existing suite exercises the feed-crawl fallback; the map
// test flips it on.
let fixtureMapUsers: string[] | null = null;
const browserRequests: Array<{ method: string; path: string; query: Record<string, unknown> }> = [];

const fakeCortex = http.createServer(async (req, res) => {
  if (req.method === 'GET' && req.url === '/api/settings') {
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ skoolOutreachEnabled: true }));
    return;
  }
  const body = await readJson(req);
  assert.equal(req.method, 'POST');
  assert.equal(req.url, '/api/internal-browser');
  assert.equal(req.headers['x-cortex-product-mcp'], 'skool');
  assert.equal(req.headers['x-cortex-browser-capability'], 'test-browser-capability');
  assert.equal(body.action, 'skool-request');
  const request = body.payload;
  browserRequests.push({ method: request.method, path: request.path, query: request.query || {} });
  let response: unknown;
  if (request.method === 'MAP_DATA') {
    response = fixtureMapUsers
      ? { status: 200, json: { supported: true, users: fixtureMapUsers, count: fixtureMapUsers.length } }
      : { status: 200, json: { supported: false, users: [], count: 0 } };
  } else if (/^\/users\/[^/]+$/.test(request.path)) {
    const id = request.path.split('/')[2];
    response = { status: 200, json: snakeMember(id, 'Map', `Member${id}`, { bio: `Mapped member ${id}`, link_linkedin: `https://www.linkedin.com/in/${id}` }) };
  } else if (fixtureStatusOverride !== null && request.path === '/self') {
    response = { status: fixtureStatusOverride, code: 'skool_signed_out', error: 'Skool is signed out in Cortex Internal Browser.' };
  } else {
  switch (request.path) {
    case '/self':
      response = { status: 200, json: { name: 'example-user-0000' } };
      break;
    case '/self/groups':
      response = {
        status: 200,
        json: {
          groups: [{
            id: 'group-1',
            name: 'test-group',
            metadata: { display_name: 'Test Group', total_members: 4, member: { role: 'member' } },
          }],
        },
      };
      break;
    case '/self/chat-blocked-users':
      response = { status: 200, json: { users: fixtureBlockedUserIds.map((id) => ({ id })) } };
      break;
    case '/login':
      assert.equal(request.method, 'OPEN_SIGN_IN');
      response = { status: 200, signInOpened: true, signInUrl: 'https://www.skool.com/login' };
      break;
    case '/test-group/about':
      response = {
        status: 200,
        text: '<script id="__NEXT_DATA__">{"buildId":"build-123","props":{"pageProps":{"currentGroup":{"id":"group-1","name":"test-group","metadata":{"displayName":"Test Group","description":"Automation discussions","categories":["general"],"pluginMinChatLevelEnabled":2,"selfChat":"on"}}}}}</script>',
      };
      break;
    case '/_next/data/build-123/test-group.json':
      if (request.query?.p) {
        const page = String(request.query.p);
        assert.ok(harvestPages[page], `unexpected feed page ${page}`);
        response = { status: 200, json: { pageProps: { postTrees: harvestPages[page], total: 2, totalPages: 2 } } };
      } else {
        response = { status: 200, json: { pageProps: { posts: [{ id: 'post-1', metadata: { title: 'How I automated a task', content: 'A practical automation discussion', labels: ['general'] }, upvotes: 4, comments: 2, author: { name: 'Member', role: 'member' } }] } } };
      }
      break;
    case '/_next/data/build-123/test-group/-/leaderboards.json':
      response = { status: 200, json: { pageProps: { leaderboard: { myLevel: fixtureMyLevel, points: fixtureMyLevel === 1 ? 0 : 5, pointsToNext: fixtureMyLevel === 1 ? 5 : 10 } } } };
      break;
    case '/_next/data/build-123/discovery.json':
      response = {
        status: 200,
        json: { pageProps: { groups: [
          { group: { id: 'group-1', name: 'test-group', metadata: { displayName: 'Already joined', totalMembers: 4, membershipModel: 'free' } } },
          { group: { id: 'group-free', name: 'free-group', metadata: { displayName: 'Free Group', totalMembers: 1200, membershipModel: 'free' } } },
          { group: { id: 'group-paid', name: 'paid-group', metadata: { displayName: 'Paid Group', totalMembers: 800, membershipModel: 'subscription' } } },
        ] } },
      };
      break;
    default: {
      if (request.path === '/free-group/about' || request.path === '/paid-group/about') {
        const free = request.path === '/free-group/about';
        response = {
          status: 200,
          text: `<script id="__NEXT_DATA__">${JSON.stringify({ buildId: 'build-123', props: { pageProps: { currentGroup: { id: free ? 'group-free' : 'group-paid', name: free ? 'free-group' : 'paid-group', metadata: free
            ? { displayName: 'Free Group', membershipModel: 'free', totalMembers: 1200, pluginMinChatLevelEnabled: 2, selfChat: 'on' }
            : { displayName: 'Paid Group', membershipModel: 'subscription', totalMembers: 800, pluginMinChatLevelEnabled: 6, selfChat: 'on' } } } } } )}</script>`,
        };
      } else if (request.path === '/posts') {
        assert.equal(request.method, 'POST');
        response = { status: 200, json: { id: `post-${browserRequests.length}` } };
      } else if (request.path === '/users/u2/chat-request') {
        assert.equal(request.method, 'POST');
        response = { status: 200, json: { channelId: 'channel-u2', messages: [] } };
      } else if (request.path === '/channels/channel-u2/messages') {
        assert.equal(request.method, 'POST');
        response = { status: 200, json: { id: 'message-u2' } };
      } else if (request.path === '/posts/harvest-post-1') {
        assert.equal(request.method, 'GET');
        response = {
          status: 200,
          json: {
            post: {
              id: 'harvest-post-1',
              metadata: {
                poll: { id: 'poll-1' },
                pollData: JSON.stringify({ option_index: fixturePollOptionIndex, entries: [{ count: 2, users: '[]' }] }),
              },
            },
          },
        };
      } else if (request.path === '/polls/poll-1/vote') {
        // Reaching this branch is the regression: option-users returns the full
        // voter list on an unanswered poll, so harvesting must never vote.
        assert.fail('harvest must never cast a poll vote');
      } else if (request.path === '/polls/poll-1/option-users') {
        assert.equal(request.method, 'GET');
        if (request.query?.offset === '0') {
          response = { status: 200, json: { users: [snakeMember('u8', 'Poll', 'PageOne', { bio: 'First page voter', link_instagram: 'https://www.instagram.com/poll-page-one' })], has_more: true } };
        } else {
          assert.equal(request.query?.offset, '30');
          response = { status: 200, json: { users: [snakeMember('u9', 'Poll', 'PageTwo', { bio: 'Second page voter' })], has_more: false } };
        }
      } else if (request.path === '/posts/harvest-post-1/vote-users') {
        assert.equal(request.method, 'GET');
        if (!request.query?.cursor) {
          response = { status: 200, json: { users: [snakeMember('u10', 'Like', 'One', { bio: 'First cursor voter', link_linkedin: 'https://www.linkedin.com/in/like-one' })], has_more: true, cursor: 'vote-cursor-1' } };
        } else {
          assert.equal(request.query.cursor, 'vote-cursor-1');
          response = { status: 200, json: { users: [snakeMember('u11', 'Like', 'Two', { bio: 'Second cursor voter' })], has_more: false, cursor: 'vote-cursor-2' } };
        }
      } else if (request.path === '/posts/harvest-post-1/comments') {
        assert.equal(request.method, 'GET');
        assert.equal(request.query?.['group-id'], 'group-1');
        response = { status: 200, json: { post_tree: { children: [{ user: snakeMember('u12', 'Top', 'Commenter', { bio: 'Top-level comment' }), children: [{ user: snakeMember('u13', 'Nested', 'Commenter', { bio: 'Nested reply' }) }] }] }, last: '' } };
      } else if (request.path === '/_next/data/build-123/%40thin-contributor.json') {
        assert.equal(request.method, 'GET');
        response = { status: 200, json: { pageProps: { user: member('u7', 'Thin', 'Contributor', { bio: 'Hydrated contributor profile', linkTwitter: 'https://x.com/thin-contributor' }) } } };
      } else {
        assert.match(request.path, /^\/_next\/data\/build-123\/test-group\/-\/members\.json$/);
        const page = String(request.query?.p || '');
        assert.ok(pages[page], `unexpected roster page ${page}`);
        const users = fixtureOverlappingMemberPage && page === '2'
          ? [pages['1'][0], pages['1'][1], member('u5', 'Overlapping', 'Page', { bio: 'Only one new member on a mostly repeated page' })]
          : pages[page];
        response = {
          status: 200,
          json: { pageProps: { roster: { users, total: 4, totalPages: 2, groupId: 'group-1' } } },
        };
      }
    }
  }
  }
  const outerStatus = fixtureStatusOverride !== null && request.path === '/self'
    ? fixtureStatusOverride
    : 200;
  res.writeHead(outerStatus, { 'content-type': 'application/json' });
  res.end(JSON.stringify(response));
});

await listen(fakeCortex);
const port = (fakeCortex.address() as { port: number }).port;
const origin = `http://127.0.0.1:${port}`;

let child: ReturnType<typeof spawn> | null = null;
try {
  process.env.CORTEX_PROJECT_DIR = projectDir;
  const { codexSkoolMcpArgs, skoolMcpSpawnSpec } = await import('../lib/skool-mcp');
  const spec = skoolMcpSpawnSpec({ origin, surface: 'cortex', sessionId: 'verify:session' });
  assert.ok(spec, 'installed Cortex surface should get a Skool MCP spawn specification');
  assert.equal(skoolMcpSpawnSpec({ origin, surface: 'builder', sessionId: 'verify:session' }), null, 'Builder must never receive Skool tools');
  assert.ok(spec.env.CORTEX_BROWSER_CAPABILITY, 'Skool bridge needs a host-issued browser capability');
  assert.equal(Object.keys(spec.env).some((key) => /cookie|auth|token/i.test(key)), false, 'Skool bridge environment must not contain credentials');
  assert.ok(codexSkoolMcpArgs(spec).some((arg) => arg.includes('mcp_servers.skool.command')));

  child = spawn(process.execPath, [path.join(root, 'scripts', 'skool-mcp', 'server.mjs')], {
    cwd: root,
    env: {
      ...process.env,
      CORTEX_CAPABILITY_ORIGIN: origin,
      CORTEX_BROWSER_CAPABILITY: 'test-browser-capability',
      SKOOL_WORKSPACE: workspace,
    },
    stdio: ['pipe', 'pipe', 'pipe'],
  });
  const rpc = createRpc(child);
  await rpc.call('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'verify-skool-mcp', version: '1.0.0' } });
  rpc.notify('notifications/initialized', {});

  const listed = await rpc.call('tools/list', {});
  const writeTools = new Set(['confirm_identity', 'draft_messages', 'harvest_members', 'publish_comment', 'publish_post', 'publish_reply', 'send_queued', 'pause_outreach', 'campaign_tick', 'purge', 'join_free_group']);
  const localWriteTools = new Set(['export_members_csv']);
  assert.deepEqual(listed.tools.map((tool: { name: string }) => tool.name).sort(), [
    'campaign_status', 'campaign_tick', 'confirm_identity', 'discover_groups', 'draft_comment', 'draft_messages', 'draft_post', 'draft_reply',
    'enrich_members', 'enrichment_status', 'export_members', 'export_members_csv', 'group_brief', 'harvest_members', 'harvest_status', 'join_free_group', 'level_status', 'list_conversations',
    'list_members', 'list_queue', 'pause_outreach', 'poll_notifications', 'prospect_report', 'publish_comment', 'publish_post',
    'publish_reply', 'purge', 'qualify_groups', 'read_conversation', 'select_targets', 'send_queued', 'session_status',
  ]);
  for (const tool of listed.tools) {
    assert.deepEqual(tool.annotations, writeTools.has(tool.name)
      ? { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false }
      : localWriteTools.has(tool.name)
        ? { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false }
      : { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false });
  }

  const status = await toolCall(rpc, 'session_status', {});
  assert.equal(status.signedIn, true);
  assert.equal(status.handle, 'example-user-0000');
  assert.deepEqual(status.groups, [{ slug: 'test-group', display: 'Test Group', members: 4, role: 'member' }]);

  const signedOutStatus = await toolCallWithFixtureStatus(rpc, 'session_status', {}, 403);
  assert.deepEqual(signedOutStatus, {
    signedIn: false,
    handle: null,
    groups: [],
    signInOpened: true,
    signInUrl: 'https://www.skool.com/login',
    retryAfterSignIn: true,
  });

  const firstExport = await toolCall(rpc, 'export_members', { group: 'test-group', maxPages: 1 });
  assert.deepEqual(pick(firstExport, ['total', 'totalPages', 'lastPage', 'fetchedPages', 'rows', 'completed', 'emailExported']), {
    total: 4, totalPages: 2, lastPage: 1, fetchedPages: 1, rows: 2, completed: false, emailExported: false,
  });
  const secondExport = await toolCall(rpc, 'export_members', { group: 'test-group', maxPages: 1 });
  assert.deepEqual(pick(secondExport, ['lastPage', 'fetchedPages', 'rows', 'completed']), { lastPage: 2, fetchedPages: 1, rows: 4, completed: true });

  fixtureOverlappingMemberPage = true;
  const overlapFirstPage = await toolCall(rpc, 'export_members', { group: 'test-group', maxPages: 1, refresh: true });
  assert.deepEqual(pick(overlapFirstPage, ['lastPage', 'rows', 'completed']), { lastPage: 1, rows: 2, completed: false });
  const stalledExport = await toolCallRaw(rpc, 'export_members', { group: 'test-group', maxPages: 1 });
  assert.equal(stalledExport.isError, true, 'a mostly repeated page must never advance the export');
  assert.match(stalledExport.text, /roster_pagination_stalled/);
  const stalledState = JSON.parse(fs.readFileSync(path.join(workspace, 'test-group', 'state.json'), 'utf8'));
  assert.equal(stalledState.version, 2);
  assert.equal(stalledState.lastPage, 1, 'an overlapping page must preserve the previous checkpoint');
  assert.equal(readJsonLines(path.join(workspace, 'test-group', 'members.jsonl')).length, 2, 'an overlapping page must not be appended');
  fixtureOverlappingMemberPage = false;
  const recoveredExport = await toolCall(rpc, 'export_members', { group: 'test-group', maxPages: 1 });
  assert.deepEqual(pick(recoveredExport, ['lastPage', 'rows', 'completed']), { lastPage: 2, rows: 4, completed: true });

  const linkedInRows = await toolCall(rpc, 'list_members', { group: 'test-group', hasLinkedin: true });
  assert.equal(linkedInRows.total, 2);
  assert.equal(linkedInRows.items.every((row: Record<string, unknown>) => !Object.hasOwn(row, 'email')), true, 'roster records must not retain email');

  const writesBeforeHarvest = browserRequests.filter((request) => request.method === 'POST').length;
  const firstHarvest = await toolCall(rpc, 'harvest_members', { group: 'test-group', pages: 1, maxRequests: 5, hydrate: 'none' });
  assert.deepEqual(pick(firstHarvest, ['pagesScanned', 'discovered', 'requestsUsed', 'nextPage', 'path']), {
    // 'auto' spends one request probing the member map, finds none, and falls
    // back to the feed with the remaining budget.
    pagesScanned: 0, discovered: 5, requestsUsed: 5, nextPage: 1, path: 'post-engagement',
  });
  const harvestWrites = browserRequests.slice(writesBeforeHarvest).filter((request) => request.method === 'POST');
  assert.deepEqual(harvestWrites, [], 'harvesting must issue no writes at all — poll voters are readable without voting');

  const harvestStatePath = path.join(workspace, 'test-group', 'harvest-state.json');
  const resumeState = JSON.parse(fs.readFileSync(harvestStatePath, 'utf8'));
  resumeState.current.taskIndex = 0;
  fs.writeFileSync(harvestStatePath, JSON.stringify(resumeState), { mode: 0o600 });
  const writesBeforeRecovery = browserRequests.filter((request) => request.method === 'POST').length;
  await toolCall(rpc, 'harvest_members', { group: 'test-group', pages: 1, maxRequests: 2, hydrate: 'none' });
  assert.equal(browserRequests.filter((request) => request.method === 'POST').length, writesBeforeRecovery, 'a resumed harvest must still issue no writes');
  assert.equal(fixturePollOptionIndex, -1, 'the fixture poll must remain unanswered throughout the harvest');

  // Budget tightened by one: with the vote removed, a harvest gets one more
  // real request out of the same allowance, so 4 now completes the page.
  const resumedPollHarvest = await toolCall(rpc, 'harvest_members', { group: 'test-group', pages: 1, maxRequests: 3, hydrate: 'none' });
  assert.equal(resumedPollHarvest.nextPage, 1, 'a bounded run must retain the active post task');
  assert.ok(browserRequests.some((request) => request.path === '/posts/harvest-post-1/vote-users' && request.query.cursor === 'vote-cursor-1'), 'the voter cursor must resume from the saved cursor, not restart');

  const completedFirstHarvest = await toolCall(rpc, 'harvest_members', { group: 'test-group', pages: 1, maxRequests: 20, hydrate: 'thin' });
  assert.deepEqual(pick(completedFirstHarvest, ['pagesScanned', 'hydrated', 'nextPage', 'full', 'thin']), {
    pagesScanned: 1, hydrated: 1, nextPage: 2, full: 13, thin: 0,
  });
  const instagramPollVoters = await toolCall(rpc, 'list_members', { group: 'test-group', hasChannel: 'instagram', engagement: 'poll_voter' });
  assert.equal(instagramPollVoters.total, 1, 'snake_case social metadata must remain queryable after harvesting');
  assert.equal(instagramPollVoters.items[0].userId, 'u8');

  // harvest_status must read the checkpoint without touching Skool: it exists to
  // be callable while a long batch is still in flight.
  const requestsBeforeStatus = browserRequests.length;
  const midStatus = await toolCall(rpc, 'harvest_status', { group: 'test-group' });
  assert.equal(browserRequests.length, requestsBeforeStatus, 'harvest_status must make no Skool request');
  assert.equal(midStatus.started, true);
  assert.equal(typeof midStatus.membersCollected, 'number');
  assert.ok(midStatus.membersCollected > 0, 'harvest_status must report members already collected');
  assert.equal(midStatus.totalPages, 2);
  assert.ok(Object.hasOwn(midStatus, 'pagesCompleted') && Object.hasOwn(midStatus, 'nextPage'));
  const unknownStatus = await toolCall(rpc, 'harvest_status', { group: 'never-harvested' });
  assert.equal(unknownStatus.started, false, 'a group with no checkpoint reports started:false, not an error');

  const secondFeedHarvest = await toolCall(rpc, 'harvest_members', { group: 'test-group', pages: 1, maxRequests: 20, hydrate: 'none' });
  assert.deepEqual(pick(secondFeedHarvest, ['pagesScanned', 'discovered', 'nextPage', 'completed']), { pagesScanned: 1, discovered: 1, nextPage: 3, completed: true });

  const memberCountBeforeRefresh = (await toolCall(rpc, 'list_members', { group: 'test-group', limit: 100, offset: 0 })).total;
  const automaticRescan = await toolCall(rpc, 'harvest_members', { group: 'test-group', pages: 1, maxRequests: 20, hydrate: 'none' });
  assert.deepEqual(pick(automaticRescan, ['pagesScanned', 'discovered', 'refreshed', 'nextPage', 'completed']), {
    pagesScanned: 1, discovered: 0, refreshed: true, nextPage: 2, completed: false,
  }, 'a new harvest must fetch feed page 1 after a completed checkpoint without erasing deduplicated members');
  const memberCountAfterRefresh = (await toolCall(rpc, 'list_members', { group: 'test-group', limit: 100, offset: 0 })).total;
  assert.equal(memberCountAfterRefresh, memberCountBeforeRefresh, 'an automatic rescan preserves previously collected members');
  const forcedPartialRescan = await toolCall(rpc, 'harvest_members', { group: 'test-group', pages: 1, maxRequests: 20, hydrate: 'none', refresh: true });
  assert.deepEqual(pick(forcedPartialRescan, ['pagesScanned', 'discovered', 'refreshed', 'nextPage', 'completed']), {
    pagesScanned: 1, discovered: 0, refreshed: true, nextPage: 2, completed: false,
  }, 'refresh must also restart an in-progress harvest from feed page 1');

  // Map path shares the feed crawl's store. test-group already holds
  // feed-harvested members, so this proves both sources converge on one
  // deduplicated roster rather than building competing ones.
  {
    const beforeMap = (await toolCall(rpc, 'list_members', { group: 'test-group', limit: 100, offset: 0 })).total;
    const usersBefore = browserRequests.filter((r) => /^\/users\//.test(r.path)).length;
    fixtureMapUsers = ['mapped-1', 'mapped-2', 'mapped-3'];
    const mapRun = await toolCall(rpc, 'harvest_members', { group: 'test-group', pages: 1, maxRequests: 20, hydrate: 'none', source: 'map', refresh: true });
    assert.equal(mapRun.map.supported, true, 'a group publishing a map reports supported');
    assert.equal(mapRun.map.total, 3);
    assert.equal(mapRun.map.remaining, 0, 'all mapped members hydrate within budget');
    assert.equal(mapRun.usedFeedCrawl, false, "source:'map' must not crawl the feed");
    const afterMap = (await toolCall(rpc, 'list_members', { group: 'test-group', limit: 100, offset: 0 })).total;
    assert.equal(afterMap, beforeMap + 3, 'mapped members join the existing store without disturbing it');
    assert.equal(browserRequests.filter((r) => /^\/users\//.test(r.path)).length, usersBefore + 3, 'exactly one profile read per unmapped member');

    // Re-running must re-fetch nobody and add nobody.
    const usersMid = browserRequests.filter((r) => /^\/users\//.test(r.path)).length;
    await toolCall(rpc, 'harvest_members', { group: 'test-group', pages: 1, maxRequests: 20, hydrate: 'none', source: 'map', refresh: true });
    assert.equal(browserRequests.filter((r) => /^\/users\//.test(r.path)).length, usersMid, 'members already stored are never re-fetched');
    const afterRerun = (await toolCall(rpc, 'list_members', { group: 'test-group', limit: 100, offset: 0 })).total;
    assert.equal(afterRerun, afterMap, 'a second map run adds no duplicates');

    // A hard stop mid-hydration must lose nobody: members are written per
    // profile, and a resume re-filters the queue so nothing is re-fetched.
    fixtureMapUsers = ['stop-1', 'stop-2', 'stop-3', 'stop-4', 'stop-5', 'stop-6'];
    const storedBeforeStop = (await toolCall(rpc, 'list_members', { group: 'test-group', limit: 100, offset: 0 })).total;
    const partial = await toolCall(rpc, 'harvest_members', { group: 'test-group', pages: 1, maxRequests: 3, hydrate: 'none', source: 'map', refresh: true });
    assert.ok(partial.map.remaining > 0, 'a budget-bounded map run stops with work left');
    const storedAfterStop = (await toolCall(rpc, 'list_members', { group: 'test-group', limit: 100, offset: 0 })).total;
    assert.ok(storedAfterStop > storedBeforeStop, 'members collected before the stop are already on disk');
    const readsBeforeResume = browserRequests.filter((r) => /^\/users\//.test(r.path)).length;
    const resumed = await toolCall(rpc, 'harvest_members', { group: 'test-group', pages: 1, maxRequests: 20, hydrate: 'none', source: 'map' });
    assert.equal(resumed.map.remaining, 0, 'the resume finishes the queue');
    const readsAfterResume = browserRequests.filter((r) => /^\/users\//.test(r.path)).length;
    const storedAfterResume = (await toolCall(rpc, 'list_members', { group: 'test-group', limit: 100, offset: 0 })).total;
    assert.equal(storedAfterResume, storedBeforeStop + 6, 'every mapped member lands exactly once across the stop');
    assert.equal(readsAfterResume - readsBeforeResume, storedAfterResume - storedAfterStop, 'the resume re-fetches only what it had not already stored');
    fixtureMapUsers = null;
  }

  const csv = await toolCall(rpc, 'export_members_csv', { group: 'test-group' });
  // 14 feed-harvested + 3 mapped + 6 from the stop/resume case.
  assert.equal(csv.rows, 23, 'the export covers feed-harvested and map-harvested members alike');
  assert.equal(csv.downloadUrl, 'cortex-download://skool-members?group=test-group');
  const csvPath = path.join(workspace, 'test-group', 'members.csv');
  const csvSource = fs.readFileSync(csvPath, 'utf8');
  assert.match(csvSource, /^userId,groupId,handle,name,bio,location,linkedin,facebook,instagram,twitter,youtube,website,bioUrls,/);
  assert.doesNotMatch(csvSource.split('\n')[0], /email/i, 'CSV must omit email by default');
  const { resolveSkoolMembersCsvDownload } = await import('../lib/skool-export-download');
  const downloadableCsv = resolveSkoolMembersCsvDownload('test-group', workspace);
  assert.equal(downloadableCsv.file, fs.realpathSync(csvPath));
  assert.equal(downloadableCsv.filename, 'test-group-members.csv');
  assert.throws(() => resolveSkoolMembersCsvDownload('../payment-methods', workspace), /valid Skool group export/);

  const routeCsvDir = path.join(projectDir, 'skool-social', 'test-group');
  fs.mkdirSync(routeCsvDir, { recursive: true, mode: 0o700 });
  fs.copyFileSync(csvPath, path.join(routeCsvDir, 'members.csv'));
  const { GET: getSkoolExport } = await import('../app/api/skool-social/export/route');
  const downloadResponse = await getSkoolExport(new Request('http://localhost/api/skool-social/export?group=test-group'));
  assert.equal(downloadResponse.status, 200);
  assert.equal(downloadResponse.headers.get('content-type'), 'text/csv; charset=utf-8');
  assert.equal(downloadResponse.headers.get('content-disposition'), 'attachment; filename="test-group-members.csv"');
  assert.equal(await downloadResponse.text(), csvSource, 'download route must stream the exact fixed CSV artifact');
  const invalidDownload = await getSkoolExport(new Request('http://localhost/api/skool-social/export?group=../payment-methods'));
  assert.equal(invalidDownload.status, 400, 'download route must reject path traversal before reading the store');

  const enrichment = await toolCall(rpc, 'enrich_members', { group: 'test-group', userIds: ['u1', 'u2'], platforms: ['linkedin', 'facebook'] });
  assert.deepEqual(enrichment.directProfiles.map((item: Record<string, unknown>) => pick(item, ['userId', 'name', 'handle', 'platform', 'url', 'confidence', 'source', 'state'])), [{ userId: 'u1', name: 'Jane Doe', handle: 'jane-doe', platform: 'linkedin', url: 'https://www.linkedin.com/in/jane-doe/', confidence: 1, source: 'skool-profile', state: 'matched' }]);
  assert.equal(enrichment.webSearches.length, 3, 'Tier 1 must run before logged-in platform search');
  assert.equal(enrichment.browserSearches.length, 0, 'Tier 2 must not run for a Tier 1 candidate');
  const enrichedCsv = await toolCall(rpc, 'export_members_csv', { group: 'test-group' });
  assert.equal(enrichedCsv.downloadUrl, 'cortex-download://skool-members?group=test-group');
  assert.match(fs.readFileSync(csvPath, 'utf8'), /https:\/\/www\.linkedin\.com\/in\/jane-doe\//, 'confirmed Tier 0 links must be exportable as CSV');
  const tierTwo = await toolCall(rpc, 'enrich_members', { group: 'test-group', userIds: ['u2'], platforms: ['linkedin', 'facebook'], tiers: [0, 2], useWebSearch: false });
  assert.equal(tierTwo.browserSearches.length, 2);
  assert.ok(tierTwo.browserSearches.every((item: { url: string }) => /^https:\/\/(www\.linkedin\.com|www\.facebook\.com)\//.test(item.url)));

  const brief = await toolCall(rpc, 'group_brief', { group: 'test-group' });
  assert.equal(brief.minChatLevel, 2);
  assert.equal(brief.myLevel, 1);
  assert.deepEqual(brief.categories, ['general']);
  const level = await toolCall(rpc, 'level_status', { group: 'test-group' });
  assert.deepEqual(pick(level, ['myLevel', 'points', 'pointsToNext', 'minChatLevel', 'chatUnlocked', 'gapToChat']), { myLevel: 1, points: 0, pointsToNext: 5, minChatLevel: 2, chatUnlocked: false, gapToChat: 1 });
  const discovered = await toolCall(rpc, 'discover_groups', { queries: ['automation'] });
  assert.deepEqual(discovered.items.map((item: Record<string, unknown>) => item.slug).sort(), ['free-group', 'paid-group'], 'joined groups must never be discovery candidates');
  const qualified = await toolCall(rpc, 'qualify_groups', { slugs: ['free-group', 'paid-group'] });
  assert.deepEqual(qualified.items.map((item: Record<string, unknown>) => pick(item, ['slug', 'minChatLevel', 'verdict'])), [
    { slug: 'free-group', minChatLevel: 2, verdict: 'ideal' },
    { slug: 'paid-group', minChatLevel: 6, verdict: 'paid' },
  ]);
  const dryPost = await toolCall(rpc, 'publish_post', { group: 'test-group', title: 'A useful question', content: 'What has worked for you?', label: 'general', dryRun: true });
  assert.equal(dryPost.dryRun, true);
  const beforeLockedSend = browserRequests.length;
  const lockedSend = await toolCallRaw(rpc, 'send_queued', { group: 'test-group', max: 1 });
  assert.equal(lockedSend.isError, true);
  assert.match(lockedSend.text, /chat_locked/);
  assert.equal(browserRequests.length, beforeLockedSend + 2, 'locked send may read the level but must make no chat request');
  assert.equal(browserRequests.slice(beforeLockedSend).some((call) => /chat-request|\/channels\//.test(call.path)), false);

  fixtureMyLevel = 2;
  const drafts = await toolCall(rpc, 'draft_messages', { group: 'test-group', userIds: ['u2'], goal: 'a practical automation peer exchange' });
  assert.equal(drafts.queued, 1);
  const writesBeforeDryRun = browserRequests.filter((request) => request.method === 'POST').length;
  const drySend = await toolCall(rpc, 'send_queued', { group: 'test-group', max: 1, dryRun: true });
  assert.equal(drySend.sent[0].dryRun, true);
  assert.equal(browserRequests.filter((request) => request.method === 'POST').length, writesBeforeDryRun, 'dry-run must never call a mutating Skool endpoint');
  const sent = await toolCall(rpc, 'send_queued', { group: 'test-group', max: 1 });
  assert.equal(sent.sent[0].userId, 'u2');
  assert.equal(browserRequests.slice(-2).map((request) => request.path).join('|'), '/users/u2/chat-request|/channels/channel-u2/messages');
  const duplicateDraft = await toolCallRaw(rpc, 'draft_messages', { group: 'test-group', userIds: ['u2'], goal: 'another goal' });
  assert.equal(duplicateDraft.isError, true, 'the ledger must prevent a member from being queued twice');
  const blockedDraft = await toolCall(rpc, 'draft_messages', { group: 'test-group', userIds: ['u3'], goal: 'a practical automation peer exchange' });
  assert.equal(blockedDraft.queued, 1);
  fixtureBlockedUserIds = ['u3'];
  const writesBeforeBlocked = browserRequests.filter((request) => request.method === 'POST').length;
  const blockedSend = await toolCall(rpc, 'send_queued', { group: 'test-group', max: 1 });
  assert.deepEqual(blockedSend.deferred, ['u3']);
  assert.equal(browserRequests.filter((request) => request.method === 'POST').length, writesBeforeBlocked, 'a platform-blocked member must never receive a chat request');
  fixtureBlockedUserIds = [];

  const rejected = await toolCallRaw(rpc, 'export_members', { group: '../payment-methods' });
  assert.equal(rejected.isError, true, 'path traversal must be rejected before a browser request');

  const statePath = path.join(workspace, 'test-group', 'state.json');
  const legacyState = JSON.parse(fs.readFileSync(statePath, 'utf8'));
  fs.writeFileSync(statePath, JSON.stringify({ ...legacyState, version: 1 }), { mode: 0o600 });
  const legacyResume = await toolCallRaw(rpc, 'export_members', { group: 'test-group', maxPages: 1 });
  assert.equal(legacyResume.isError, true, 'unvalidated legacy snapshots must require an explicit refresh');
  assert.match(legacyResume.text, /roster_refresh_required/);

  const actionSource = fs.readFileSync(path.join(root, 'lib', 'internal-browser-actions.ts'), 'utf8');
  const electronSource = fs.readFileSync(path.join(root, 'electron', 'internal-browser-main.js'), 'utf8');
  const downloadRouteSource = fs.readFileSync(path.join(root, 'app', 'api', 'skool-social', 'export', 'route.ts'), 'utf8');
  const linkTargetsSource = fs.readFileSync(path.join(root, 'components', 'markdown', 'linkTargets.ts'), 'utf8');
  assert.match(actionSource, /'skool-request'/);
  assert.doesNotMatch(actionSource.match(/server-only[^\n]*/)?.[0] || '', /skool-request[^\n]*agent/);
  assert.match(electronSource, /const SKOOL_REQUEST_RULES/);
  assert.match(electronSource, /self.*groups/);
  assert.match(electronSource, /method === 'OPEN_SIGN_IN'/);
  assert.match(electronSource, /await navigate\('https:\/\/www\.skool\.com\/login'\)/);
  assert.doesNotMatch(electronSource, /\/self\/payment-methods/);
  assert.match(electronSource, /chat-request/);
  assert.match(electronSource, /\/posts\\\/\[A-Za-z0-9_-\].*vote-users/);
  assert.match(electronSource, /\/polls\\\/\[A-Za-z0-9_-\].*option-users/);
  assert.doesNotMatch(electronSource, /\/polls\\\/\[A-Za-z0-9_-\].*vote\$/);
  assert.doesNotMatch(electronSource, /cancel-vote|change-vote/);
  assert.doesNotMatch(electronSource, /pollVote/);
  // The map file is a signed URL the caller must never be able to supply.
  assert.match(electronSource, /method === 'MAP_DATA'/);
  assert.match(electronSource, /hostname !== 'files\.skool\.com'/, 'the map fetch must pin the asset host');
  assert.match(electronSource, /\/users\\\/\[A-Za-z0-9_-\]/, 'profile reads must be whitelisted');
  assert.match(electronSource, /map\\\.json/, 'the map page must be whitelisted');
  assert.match(electronSource, /SKOOL_BUCKETS/, 'rate limiting must be per-endpoint');
  assert.match(downloadRouteSource, /resolveSkoolMembersCsvDownload/);
  assert.match(downloadRouteSource, /Content-Disposition/);
  assert.match(linkTargetsSource, /cortex-download:/);
  assert.match(linkTargetsSource, /skool-members/);
  assert.match(linkTargetsSource, /sandboxCsvArtifact/);
} finally {
  if (child) {
    try { child.stdin?.end(); } catch {}
    try { child.kill('SIGTERM'); } catch {}
  }
  await close(fakeCortex);
  fs.rmSync(temporary, { recursive: true, force: true });
}

console.log('Skool MCP verification passed');

function member(userId: string, firstName: string, lastName: string, metadata: Record<string, unknown>) {
  return {
    id: userId,
    name: `${firstName.toLowerCase()}-${lastName.toLowerCase()}`,
    firstName,
    lastName,
    metadata,
    member: { userId, groupId: 'group-1', role: 'member', approvedAt: '2026-01-01T00:00:00.000Z' },
  };
}

function snakeMember(userId: string, firstName: string, lastName: string, metadata: Record<string, unknown>) {
  return {
    id: userId,
    name: `${firstName.toLowerCase()}-${lastName.toLowerCase()}`,
    first_name: firstName,
    last_name: lastName,
    metadata,
    member: { user_id: userId, group_id: 'group-1', role: 'member', approved_at: '2026-01-01T00:00:00.000Z' },
  };
}

function createRpc(child: ReturnType<typeof spawn>) {
  let nextId = 1;
  let buffer = '';
  let stderr = '';
  const pending = new Map<number, { resolve: (value: any) => void; reject: (error: Error) => void }>();
  child.stdout?.on('data', (chunk) => {
    buffer += chunk.toString('utf8');
    let newline;
    while ((newline = buffer.indexOf('\n')) >= 0) {
      const line = buffer.slice(0, newline).trim();
      buffer = buffer.slice(newline + 1);
      if (!line) continue;
      let message: any;
      try { message = JSON.parse(line); } catch { continue; }
      const waiter = pending.get(message.id);
      if (!waiter) continue;
      pending.delete(message.id);
      if (message.error) waiter.reject(new Error(message.error.message || JSON.stringify(message.error)));
      else waiter.resolve(message.result);
    }
  });
  child.stderr?.on('data', (chunk) => { stderr += chunk.toString('utf8'); });
  child.on('exit', (code) => {
    for (const waiter of pending.values()) waiter.reject(new Error(`Skool MCP exited early (${code}): ${stderr.slice(-1000)}`));
    pending.clear();
  });
  return {
    call(method: string, params: unknown) {
      const id = nextId++;
      child.stdin?.write(`${JSON.stringify({ jsonrpc: '2.0', id, method, params })}\n`);
      return new Promise<any>((resolve, reject) => pending.set(id, { resolve, reject }));
    },
    notify(method: string, params: unknown) {
      child.stdin?.write(`${JSON.stringify({ jsonrpc: '2.0', method, params })}\n`);
    },
  };
}

async function toolCall(rpc: ReturnType<typeof createRpc>, name: string, args: unknown) {
  const result = await toolCallRaw(rpc, name, args);
  assert.notEqual(result.isError, true, `${name} failed: ${result.text}`);
  return JSON.parse(result.text);
}

async function toolCallRaw(rpc: ReturnType<typeof createRpc>, name: string, args: unknown) {
  const result = await rpc.call('tools/call', { name, arguments: args });
  return { isError: result.isError === true, text: result.content?.find((item: { type: string }) => item.type === 'text')?.text || '' };
}

async function toolCallWithFixtureStatus(rpc: ReturnType<typeof createRpc>, name: string, args: unknown, status: number) {
  fixtureStatusOverride = status;
  try {
    return await toolCall(rpc, name, args);
  } finally {
    fixtureStatusOverride = null;
  }
}

function pick(value: Record<string, unknown>, keys: string[]) {
  return Object.fromEntries(keys.map((key) => [key, value[key]]));
}

function readJsonLines(file: string) {
  return fs.readFileSync(file, 'utf8').split('\n').filter(Boolean).map((line) => JSON.parse(line));
}

function readJson(req: http.IncomingMessage): Promise<any> {
  return new Promise((resolve, reject) => {
    let source = '';
    req.setEncoding('utf8');
    req.on('data', (chunk) => { source += chunk; });
    req.on('end', () => {
      try { resolve(JSON.parse(source)); } catch (error) { reject(error); }
    });
    req.on('error', reject);
  });
}

function listen(server: http.Server): Promise<void> {
  return new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
}

function close(server: http.Server): Promise<void> {
  return new Promise((resolve) => server.close(() => resolve()));
}
