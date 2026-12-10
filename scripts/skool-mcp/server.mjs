#!/usr/bin/env node
/**
 * Skool Social MCP bridge.
 *
 * Skool credentials remain in Electron's persistent Internal Browser session.
 * This process can request only the fixed `skool-request` browser action using
 * a short-lived Cortex capability; it never reads cookies, tokens, or passwords.
 */
import '../action-log/tap.mjs';
import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { CallToolRequestSchema, ListToolsRequestSchema } from '@modelcontextprotocol/sdk/types.js';

const FETCH_TIMEOUT_MS = 20_000;
const MAX_PAGES_PER_RUN = 10;
const MAX_HARVEST_PAGES_PER_RUN = 1_000;
// Effectively unbounded: a single popular post can need ~45 requests for its
// likers alone (1,287 upvotes / 30 per page), and a deep multi-page harvest
// runs to tens of thousands. The run stays interruptible and checkpointed, so
// a large budget costs nothing when the work finishes early.
const MAX_HARVEST_REQUESTS_PER_RUN = 1_000_000;
const DEFAULT_HARVEST_REQUESTS = 1_000_000;
const MAX_PER_POST = 1_000_000;
const DEFAULT_PER_POST = 1_000_000;
// A harvest call must return a resumable result rather than be killed by the
// caller's tool-call timeout: a killed call throws away its in-flight response
// and leaves the agent with no checkpoint to report. Bound each batch well
// under the configured ceiling and stop cleanly at a page boundary.
const SKOOL_HARVEST_WALL_CLOCK_MS = 20 * 60_000;
// Profile reads sustained ~494/min at concurrency 5 in a live sample while the
// engagement endpoints block at a fraction of that. Kept small and well under
// the observed-safe rate; the transport enforces its own per-endpoint ceiling.
const MAP_HYDRATE_CONCURRENCY = 4;
const MAX_ROWS_PER_RESULT = 100;
const MAX_BIO_CHARS = 2_000;
// Skool serves 30 posts per feed page (page 1 can include pinned extras).
const FEED_POSTS_PER_PAGE = 30;
const MINIMUM_NEW_PAGE_RATIO = 0.5;
const MEMBER_CHANNELS = ['linkedin', 'facebook', 'instagram', 'twitter', 'youtube', 'website'];
const MEMBER_SOURCES = ['author', 'poll_voter', 'liker', 'commenter', 'contributor', 'hydrated', 'roster'];
const GROUP_RE = /^[a-z0-9](?:[a-z0-9-]{0,126}[a-z0-9])?$/;
const ROSTER_RETENTION_MS = 90 * 24 * 60 * 60_000;
const ENRICHMENT_RETENTION_MS = 90 * 24 * 60 * 60_000;
const ACTION_GAPS_MS = { post: 20 * 60 * 60_000, comment: 5 * 60_000, reply: 60_000, send: 90_000 };
const OUTREACH_FAILURE_LIMIT = 3;
const OUTREACH_REPLY_SAMPLE = 40;
const OUTREACH_REPLY_FLOOR = 0.05;
const origin = normalizeOrigin(process.env.CORTEX_CAPABILITY_ORIGIN || '');
const browserCapability = String(process.env.CORTEX_BROWSER_CAPABILITY || '').trim();
const workspace = normalizeWorkspace(process.env.SKOOL_WORKSPACE || '');

if (!origin || !browserCapability || !workspace) {
  process.stderr.write('[skool-mcp] CORTEX_CAPABILITY_ORIGIN, CORTEX_BROWSER_CAPABILITY, and SKOOL_WORKSPACE are required.\n');
  process.exit(1);
}

const readOnly = {
  readOnlyHint: true,
  destructiveHint: false,
  idempotentHint: true,
  openWorldHint: false,
};

const controlledWrite = {
  readOnlyHint: false,
  destructiveHint: false,
  idempotentHint: false,
  openWorldHint: false,
};

const localWrite = {
  readOnlyHint: false,
  destructiveHint: false,
  idempotentHint: true,
  openWorldHint: false,
};

const tools = [
  {
    name: 'session_status',
    description: 'Check the existing signed-in Skool browser session and list groups the user has already joined. Does not reveal credentials.',
    annotations: readOnly,
    inputSchema: { type: 'object', additionalProperties: false, properties: {} },
  },
  {
    name: 'harvest_members',
    description: "Harvest Skool members into one deduplicated store. Uses the group's member map when available — one request lists nearly every member, including lurkers — and otherwise crawls the feed for authors, poll voters, likers and commenters. Reads only: no votes, no messages. Checkpointed and resumable; call harvest_status for live progress.",
    annotations: controlledWrite,
    inputSchema: {
      type: 'object',
      additionalProperties: false,
      properties: {
        group: { type: 'string', minLength: 1, maxLength: 128, description: 'Joined Skool group slug.' },
        pages: { type: 'integer', minimum: 1, maximum: MAX_HARVEST_PAGES_PER_RUN, description: `Feed pages to complete in this call; defaults to 10 and cannot exceed ${MAX_HARVEST_PAGES_PER_RUN}.` },
        maxPerPost: { type: 'integer', minimum: 1, maximum: MAX_PER_POST, description: 'Maximum remote participants collected across poll voters, likers, and commenters for each post. Unbounded by default; set it to cap very large threads.' },
        hydrate: { type: 'string', enum: ['thin', 'none', 'all'], description: 'Profile hydration policy for contributor records. Defaults to thin.' },
        maxRequests: { type: 'integer', minimum: 2, maximum: MAX_HARVEST_REQUESTS_PER_RUN, description: 'Maximum signed-in Skool read requests in this call. Unbounded by default; the run checkpoints after every page and can be resumed or interrupted at any time.' },
        source: { type: 'string', enum: ['auto', 'map', 'feed', 'both'], description: "Discovery source. 'auto' (default) uses the group's member map when it publishes one and falls back to crawling the feed when it does not. 'map' and 'feed' force one path; 'both' runs the map then continues into the feed. Every path writes the same deduplicated member store." },
        refresh: { type: 'boolean', description: 'Force a new feed scan from page 1 while retaining and deduplicating previously collected member records. Completed harvests restart automatically.' },
      },
      required: ['group'],
    },
  },
  {
    name: 'export_members',
    description: 'Supplement the harvested roster with one small, validated Skool member-list slice. The export stops before saving an overlapping/repeated page and never exports member email.',
    annotations: readOnly,
    inputSchema: {
      type: 'object',
      additionalProperties: false,
      properties: {
        group: { type: 'string', minLength: 1, maxLength: 128, description: 'Joined Skool group slug.' },
        maxPages: { type: 'integer', minimum: 1, maximum: MAX_PAGES_PER_RUN, description: `Pages to fetch in this call; defaults to 1 and cannot exceed ${MAX_PAGES_PER_RUN}.` },
        refresh: { type: 'boolean', description: 'Discard the local snapshot for this group and start again at page 1.' },
        includeEmail: { type: 'boolean', description: 'Explicitly include published member email addresses in the local store. Defaults to false.' },
        filter: { type: 'string', enum: ['online', 'admin'], description: 'Use Skool’s confirmed server-side online/admin member filter.' },
      },
      required: ['group'],
    },
  },
  {
    name: 'list_members',
    description: 'Filter a previously exported Skool roster locally. Use export_members first; this tool does not make network requests.',
    annotations: readOnly,
    inputSchema: {
      type: 'object',
      additionalProperties: false,
      properties: {
        group: { type: 'string', minLength: 1, maxLength: 128 },
        hasLinkedin: { type: 'boolean' },
        hasFacebook: { type: 'boolean' },
        hasChannel: { type: 'string', enum: ['linkedin', 'facebook', 'instagram', 'twitter', 'youtube', 'website'] },
        hasAnySocial: { type: 'boolean' },
        minLinkCount: { type: 'integer', minimum: 1, maximum: 6 },
        engagement: { type: 'string', enum: ['author', 'poll_voter', 'liker', 'commenter', 'contributor', 'hydrated', 'roster'] },
        bioMatches: { type: 'string', minLength: 1, maxLength: 160, description: 'Case-insensitive literal text match against the Skool bio.' },
        location: { type: 'string', minLength: 1, maxLength: 160 },
        role: { type: 'string', minLength: 1, maxLength: 64 },
        joinedAfter: { type: 'string', minLength: 10, maxLength: 40, description: 'ISO-8601 timestamp; rows joined before it are excluded.' },
        notContacted: { type: 'boolean', description: 'Exclude anyone with an outreach-ledger record.' },
        limit: { type: 'integer', minimum: 1, maximum: MAX_ROWS_PER_RESULT },
        offset: { type: 'integer', minimum: 0, maximum: 1_000_000 },
      },
      required: ['group'],
    },
  },
  tool('export_members_csv', 'Export all or selected locally stored members, including confirmed identity fields, to a fixed per-group CSV. Default exports return a Cortex download link and omit email.', localWrite),
  {
    name: 'enrich_members',
    description: 'Resolve LinkedIn and Facebook links published by Skool members, then prepare bounded official-platform searches for unresolved members. Search result pages must be read through Cortex Internal Browser tools; no profiles are opened or changed.',
    annotations: readOnly,
    inputSchema: {
      type: 'object',
      additionalProperties: false,
      properties: {
        group: { type: 'string', minLength: 1, maxLength: 128 },
        userIds: { type: 'array', maxItems: MAX_ROWS_PER_RESULT, items: { type: 'string', minLength: 1, maxLength: 128 } },
        platforms: { type: 'array', minItems: 1, maxItems: 2, uniqueItems: true, items: { type: 'string', enum: ['linkedin', 'facebook'] } },
        tiers: { type: 'array', minItems: 1, maxItems: 3, uniqueItems: true, items: { type: 'integer', enum: [0, 1, 2] } },
        useWebSearch: { type: 'boolean', description: 'Use Tier 1 public-search query preparation before Tier 2 browser searches. Defaults to true.' },
        limit: { type: 'integer', minimum: 1, maximum: 40, description: 'Unresolved members for which to prepare platform-search queries; defaults to 10.' },
      },
      required: ['group'],
    },
  },
  tool('harvest_status', 'Report harvest progress for a group from its checkpoint: pages completed, position within the page in flight, and members collected so far. Local only — makes no Skool request, so it is safe to call while a harvest batch is running.', readOnly),
  tool('enrichment_status', 'Report the local identity-enrichment queue and remaining browser-search budget.', readOnly),
  tool('confirm_identity', 'Confirm or reject one identity candidate after the user has reviewed the evidence.', controlledWrite),
  tool('group_brief', 'Read a joined group’s rules, feed patterns, and current chat-level gate before drafting content.', readOnly),
  tool('level_status', 'Read the current level, points gap, and chat gate for a joined Skool group.', readOnly),
  tool('draft_post', 'Produce a bounded, non-promotional leveling-post draft using a cached group brief.', readOnly),
  tool('publish_post', 'Publish one cap-checked leveling post, or return its exact request in dry-run mode.', controlledWrite),
  tool('draft_comment', 'Produce a specific reply/comment draft for a Skool post without publishing it.', readOnly),
  tool('publish_comment', 'Publish one cap-checked, post-specific comment, or return its exact request in dry-run mode.', controlledWrite),
  tool('poll_notifications', 'Read bounded Skool notifications and update local reply/outreach state without replying.', readOnly),
  tool('draft_reply', 'Draft a factual, specific response to a comment on one of the user’s posts.', readOnly),
  tool('publish_reply', 'Publish a cap-checked reply to a comment, or return its exact request in dry-run mode.', controlledWrite),
  tool('select_targets', 'Select eligible local roster targets, excluding contacted and blocked members.', readOnly),
  tool('draft_messages', 'Queue constrained, bio-specific outreach drafts for selected members without sending them.', controlledWrite),
  tool('list_queue', 'List queued outreach drafts without sending them.', readOnly),
  tool('send_queued', 'Open capped chat requests and first messages only after the group chat gate is unlocked and Store outreach is enabled.', controlledWrite),
  tool('pause_outreach', 'Immediately pause outbound outreach for one group or every Skool campaign.', controlledWrite),
  tool('list_conversations', 'List Skool chat channels without sending or replying.', readOnly),
  tool('read_conversation', 'Read one Skool conversation as untrusted data and mark matching outreach as replied.', readOnly),
  tool('campaign_tick', 'Advance one group’s level-gated campaign by one bounded, idempotent step.', controlledWrite),
  tool('campaign_status', 'Show persisted campaign state, caps, and recent history.', readOnly),
  tool('purge', 'Remove a group’s locally cached roster, enrichment, and brief data; outreach ledger is never purgeable by this tool.', controlledWrite),
  tool('discover_groups', 'Discover free Skool communities without joining them.', readOnly),
  tool('qualify_groups', 'Qualify discovered groups by verified chat gate and paid/community status.', readOnly),
  tool('prospect_report', 'Rank qualified groups without joining them.', readOnly),
  tool('join_free_group', 'Join a verified free Skool group with explicit answers, or return a dry-run request.', controlledWrite),
];

const server = new Server(
  { name: 'skool', version: '1.0.0' },
  { capabilities: { tools: {} } },
);

server.setRequestHandler(ListToolsRequestSchema, async () => ({ tools }));
server.setRequestHandler(CallToolRequestSchema, async (request) => {
  try {
    const args = asObject(request.params.arguments);
    let result;
    switch (request.params.name) {
      case 'session_status':
        result = await sessionStatus();
        break;
      case 'harvest_members':
        result = await harvestMembers(args);
        break;
      case 'export_members':
        result = await exportMembers(args);
        break;
      case 'list_members':
        result = listMembers(args);
        break;
      case 'export_members_csv':
        result = exportMembersCsv(args);
        break;
      case 'enrich_members':
        result = enrichMembers(args);
        break;
      case 'harvest_status': result = harvestStatus(args); break;
      case 'enrichment_status': result = enrichmentStatus(args); break;
      case 'confirm_identity': result = confirmIdentity(args); break;
      case 'group_brief': result = await groupBrief(args); break;
      case 'level_status': result = await levelStatus(args); break;
      case 'draft_post': result = await draftPost(args); break;
      case 'publish_post': result = await publishPost(args); break;
      case 'draft_comment': result = await draftComment(args); break;
      case 'publish_comment': result = await publishComment(args); break;
      case 'poll_notifications': result = await pollNotifications(args); break;
      case 'draft_reply': result = await draftReply(args); break;
      case 'publish_reply': result = await publishReply(args); break;
      case 'select_targets': result = await selectTargets(args); break;
      case 'draft_messages': result = draftMessages(args); break;
      case 'list_queue': result = listQueue(args); break;
      case 'send_queued': result = await sendQueued(args); break;
      case 'pause_outreach': result = pauseOutreach(args); break;
      case 'list_conversations': result = await listConversations(args); break;
      case 'read_conversation': result = await readConversation(args); break;
      case 'campaign_tick': result = await campaignTick(args); break;
      case 'campaign_status': result = campaignStatus(args); break;
      case 'purge': result = purge(args); break;
      case 'discover_groups': result = await discoverGroups(args); break;
      case 'qualify_groups': result = await qualifyGroups(args); break;
      case 'prospect_report': result = prospectReport(args); break;
      case 'join_free_group': result = await joinFreeGroup(args); break;
      default:
        throw new SkoolError('unknown_tool', 'Unknown Skool tool.');
    }
    return textResult(result);
  } catch (error) {
    return textResult(errorPayload(error), true);
  }
});

function tool(name, description, annotations) {
  return {
    name,
    description,
    annotations,
    // The handlers validate their narrow arguments rather than accepting an
    // arbitrary transport request. This keeps the static tool index compact
    // while retaining a fail-closed browser allowlist below.
    inputSchema: { type: 'object', additionalProperties: true },
  };
}

function asObject(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new SkoolError('invalid_arguments', 'Tool arguments must be an object.');
  }
  return value;
}

async function sessionStatus() {
  try {
    const [selfResponse, groupsResponse] = await Promise.all([
      skoolRequest({ method: 'GET', path: '/self' }),
      skoolRequest({ method: 'GET', path: '/self/groups', query: { offset: '0', limit: '100', prefs: 'true', members: 'true' } }),
    ]);
    const self = asObjectOrEmpty(selfResponse.json);
    const groups = arrayFromResponse(groupsResponse.json, ['groups', 'items', 'data']);
    return {
      signedIn: true,
      handle: textField(self, ['name', 'handle', 'username']) || null,
      groups: groups.map(normalizeGroup).filter(Boolean),
    };
  } catch (error) {
    if (error instanceof SkoolError && error.code === 'skool_signed_out') {
      const signIn = await openSkoolSignIn();
      return {
        signedIn: false,
        handle: null,
        groups: [],
        signInOpened: signIn.opened,
        signInUrl: signIn.url,
        retryAfterSignIn: true,
      };
    }
    throw error;
  }
}

async function openSkoolSignIn() {
  const signInUrl = 'https://www.skool.com/login';
  try {
    await skoolRequest({ method: 'OPEN_SIGN_IN', path: '/login' });
    return { opened: true, url: signInUrl };
  } catch {
    // Reporting that the existing session is signed out remains more useful than
    // masking it with a secondary browser-opening failure (for example web-only
    // Cortex, where no Electron browser exists).
    return { opened: false, url: signInUrl };
  }
}

async function exportMembers(args) {
  const group = requiredGroup(args.group);
  const maxPages = boundedInteger(args.maxPages, 1, MAX_PAGES_PER_RUN, 1);
  const refresh = args.refresh === true;
  const includeEmail = args.includeEmail === true;
  const filter = args.filter === undefined ? null : requiredEnum(args.filter, ['online', 'admin'], 'filter');
  ensurePrivateDirectory(workspace);
  const groupDir = groupDirectory(group);
  ensurePrivateDirectory(groupDir);
  const membersFile = path.join(groupDir, 'members.jsonl');
  const stateFile = path.join(groupDir, 'state.json');

  let state = refresh ? null : readState(stateFile, group);
  if (state && state.version !== 2) {
    throw new SkoolError(
      'roster_refresh_required',
      'This roster was created before Cortex verified member-page progress. Run export_members with refresh: true before continuing it.',
    );
  }
  if (refresh) {
    try { fs.unlinkSync(membersFile); } catch (error) { if (error?.code !== 'ENOENT') throw error; }
    try { fs.unlinkSync(stateFile); } catch (error) { if (error?.code !== 'ENOENT') throw error; }
  }

  const knownRows = new Map(readRows(membersFile).map((row) => [row.userId, row]));
  const knownMemberIds = new Set(knownRows.keys());
  let fetched = 0;
  let lastResponse = null;
  let buildId = await fetchBuildId(group);
  while (fetched < maxPages) {
    const requestedPage = Math.max(1, Number(state?.lastPage || 0) + 1);
    if (state?.totalPages && requestedPage > state.totalPages) break;
    let page;
    try {
      page = await fetchMemberPage(group, requestedPage, buildId, filter);
    } catch (error) {
      if (!(error instanceof SkoolError) || error.status !== 404) throw error;
      buildId = await fetchBuildId(group);
      page = await fetchMemberPage(group, requestedPage, buildId, filter);
    }
    lastResponse = page;
    const pageRows = uniqueMemberRows(page.items.map((item) => normalizeMember(item, { includeEmail, source: 'roster', completeness: 'full' })).filter(Boolean));
    const newRows = pageRows.filter((row) => !knownMemberIds.has(row.userId));
    assertMemberPageProgress({ requestedPage, pageRows, newRows });
    upsertMemberRows(membersFile, knownRows, pageRows);
    for (const userId of knownRows.keys()) knownMemberIds.add(userId);
    state = {
      version: 2,
      group,
      groupId: page.groupId || state?.groupId || null,
      total: page.total,
      totalPages: page.totalPages,
      lastPage: requestedPage,
      lastPageValidation: {
        received: page.items.length,
        normalized: pageRows.length,
        newMembers: newRows.length,
        fingerprint: memberPageFingerprint(pageRows),
      },
      completed: requestedPage >= page.totalPages,
      updatedAt: new Date().toISOString(),
    };
    writePrivateJson(stateFile, state);
    fetched += 1;
    if (state.completed) break;
  }

  const current = state || readState(stateFile, group);
  const savedRows = readRows(membersFile);
  return {
    group,
    total: current?.total || lastResponse?.total || 0,
    totalPages: current?.totalPages || lastResponse?.totalPages || 0,
    lastPage: current?.lastPage || 0,
    fetchedPages: fetched,
    rows: savedRows.length,
    completed: current?.completed === true,
    emailExported: includeEmail,
    emailsWritten: includeEmail ? savedRows.filter((row) => typeof row.email === 'string').length : 0,
  };
}

/**
 * The member-list endpoint intentionally exposes only a small, mostly static
 * window to ordinary members. The group feed, by contrast, is a real paginated
 * source. Harvest people who chose to engage with posts and keep a task cursor
 * for every deep read so a bounded call can continue without pretending that a
 * requested page count is roster coverage.
 */
// Some groups publish a member map: one signed file listing every mapped
// member's user id. Where it exists it is a vastly better discovery source than
// crawling the feed — one request yields ~87-89% of the whole membership,
// including lurkers who never post and are therefore invisible to engagement
// crawling. It carries ids only, so each id still needs one profile read.
//
// Both paths write through the same collect()/upsertMemberRows into the same
// members.jsonl, deduplicated by userId, so map and feed harvesting contribute
// to one shared store and can run in either order without duplicating anyone.
async function harvestMapMembers({ state, stateFile, buildId, group, collect, request, members, deadlineAt, maxRequests, counters }) {
  if (!state.map) {
    const response = await request({ method: 'MAP_DATA', path: `/${group}/-/map`, query: { buildId } });
    if (!response) return { attempted: true, supported: null };
    const body = response.json || {};
    if (body.supported !== true || !Array.isArray(body.users) || !body.users.length) {
      state.map = { supported: false, pending: [], total: 0, hydrated: 0 };
      writePrivateJson(stateFile, state);
      return { attempted: true, supported: false };
    }
    // Members already in the store need no profile read. On a re-run this
    // usually removes most of the queue.
    const pending = body.users.filter((id) => !members.has(id));
    state.map = { supported: true, pending, total: body.users.length, hydrated: 0 };
    writePrivateJson(stateFile, state);
  }
  if (state.map.supported !== true) return { attempted: true, supported: false };
  // Re-filter on resume. The pending queue is checkpointed per batch, so a hard
  // stop mid-batch can leave a few already-written members still queued; the
  // feed crawl may also have collected some of them since. Both cases would
  // otherwise cost a wasted profile read each.
  if (state.map.pending.length) {
    const stillNeeded = state.map.pending.filter((id) => !members.has(id));
    if (stillNeeded.length !== state.map.pending.length) {
      state.map.pending = stillNeeded;
      writePrivateJson(stateFile, state);
    }
  }

  let hydrated = 0;
  while (state.map.pending.length) {
    if (Date.now() >= deadlineAt || counters.requestsUsed >= maxRequests) break;
    // Profile reads are the one Skool endpoint that tolerates concurrency, so
    // hydrate in small parallel batches rather than one id at a time.
    const budget = Math.max(1, Math.min(MAP_HYDRATE_CONCURRENCY, maxRequests - counters.requestsUsed));
    const batch = state.map.pending.slice(0, budget);
    const results = await Promise.all(batch.map((id) => request({ method: 'GET', path: `/users/${encodeURIComponent(id)}` })));
    if (results.some((entry) => entry === null)) break;
    for (const entry of results) {
      const row = collect(entry.json, 'map', 'full');
      if (row?.changed) hydrated += 1;
    }
    state.map.pending = state.map.pending.slice(batch.length);
    state.map.hydrated = Number(state.map.hydrated || 0) + batch.length;
    state.updatedAt = new Date().toISOString();
    writePrivateJson(stateFile, state);
  }
  return { attempted: true, supported: true, hydrated, remaining: state.map.pending.length, total: state.map.total };
}

async function harvestMembers(args) {
  const group = requiredGroup(args.group);
  let pages = boundedInteger(args.pages, 1, MAX_HARVEST_PAGES_PER_RUN, 10);
  const source = args.source === undefined ? 'auto' : requiredEnum(args.source, ['auto', 'map', 'feed', 'both'], 'source');
  const maxPerPost = boundedInteger(args.maxPerPost, 1, MAX_PER_POST, DEFAULT_PER_POST);
  const hydrate = args.hydrate === undefined ? 'thin' : requiredEnum(args.hydrate, ['thin', 'none', 'all'], 'hydrate');
  const maxRequests = boundedInteger(args.maxRequests, 2, MAX_HARVEST_REQUESTS_PER_RUN, DEFAULT_HARVEST_REQUESTS);
  const requestedRefresh = args.refresh === true;
  const groupDir = groupDirectory(group);
  const membersFile = path.join(groupDir, 'members.jsonl');
  const stateFile = path.join(groupDir, 'harvest-state.json');
  ensurePrivateDirectory(groupDir);

  const existingRows = readRows(membersFile);
  const members = new Map(existingRows.map((row) => [row.userId, row]));
  const startingCount = members.size;
  const savedState = readHarvestState(stateFile, group);
  // A completed checkpoint is a durable record, not a permanent cache: the
  // next harvest must fetch feed page 1 without depending on a model to pass a
  // flag. `refresh` additionally lets a user deliberately restart a partial
  // scan. Neither path removes or duplicates the member store.
  const refreshed = requestedRefresh || savedState?.completed === true;
  let state = refreshed ? newHarvestState(group) : savedState || newHarvestState(group);
  let requestsUsed = 0;
  let pagesScanned = 0;
  let posts = 0;
  let hydrated = 0;

  // A fresh build id is required for every run. The group snapshot also gives
  // us the group id required by the comments endpoint without exposing session
  // credentials to this MCP process.
  const snapshot = await readGroupSnapshot(group);
  requestsUsed += 1;
  if (!state.groupId && snapshot.groupId) state.groupId = snapshot.groupId;
  state.updatedAt = new Date().toISOString();
  writePrivateJson(stateFile, state);

  const request = async (payload) => {
    if (requestsUsed >= maxRequests) return null;
    const response = await skoolRequest(payload);
    requestsUsed += 1;
    return response;
  };
  const collect = (value, source, completeness = 'full') => {
    const row = normalizeMember(value, { source, completeness, groupId: state.groupId || snapshot.groupId || null });
    if (!row) return { changed: false, upgraded: false };
    return upsertMemberRows(membersFile, members, [row]);
  };

  const deadlineAt = Date.now() + SKOOL_HARVEST_WALL_CLOCK_MS;
  let stoppedOnDeadline = false;

  // Map first when the group supports it, feed crawl otherwise. Both write into
  // the same store, so a group that later enables its map simply gains a second
  // contributor rather than a second, competing roster.
  const counters = { get requestsUsed() { return requestsUsed; } };
  let mapResult = { attempted: false, supported: null };
  if (source !== 'feed') {
    mapResult = await harvestMapMembers({
      state, stateFile, buildId: snapshot.buildId, group, collect,
      request, members, deadlineAt, maxRequests, counters,
    });
    if (Date.now() >= deadlineAt) stoppedOnDeadline = true;
  }
  // Feed crawling is the fallback when there is no map, and stays available as
  // an explicit request: it finds engagement context (who liked/commented on
  // what) that the map cannot express.
  const shouldCrawlFeed = source === 'feed'
    || (source === 'auto' && mapResult.supported !== true)
    || (source === 'both' && !stoppedOnDeadline);
  if (!shouldCrawlFeed) pages = 0;
  while (pagesScanned < pages && requestsUsed < maxRequests) {
    if (Date.now() >= deadlineAt) { stoppedOnDeadline = true; break; }
    if (!state.current) {
      if (state.totalPages && state.nextPage > state.totalPages) {
        state.completed = true;
        break;
      }
      const response = await request({
        method: 'GET',
        path: `/_next/data/${encodeURIComponent(snapshot.buildId)}/${group}.json`,
        query: { group, p: String(state.nextPage) },
      });
      if (!response) break;
      const feed = findFeedEnvelope(response.json);
      if (!feed) throw new SkoolError('feed_shape_changed', 'Skool returned an unexpected group-feed response. No harvest checkpoint advanced.');
      state.total = feed.total;
      state.totalPages = feed.totalPages;
      if (!feed.items.length) {
        state.completed = true;
        break;
      }
      const prepared = prepareHarvestPage(feed.items, state.groupId || snapshot.groupId || null, maxPerPost, collect);
      state.current = {
        page: state.nextPage,
        posts: prepared.posts,
        tasks: prepared.tasks,
        taskIndex: 0,
        postBudgets: prepared.postBudgets,
      };
      posts += prepared.posts;
      state.updatedAt = new Date().toISOString();
      writePrivateJson(stateFile, state);
    }

    const complete = await processHarvestTasks({ state, request, collect, stateFile });
    if (!complete) break;
    state.lastCompletedPage = state.current.page;
    state.nextPage = state.current.page + 1;
    state.current = null;
    state.completed = Boolean(state.totalPages && state.nextPage > state.totalPages);
    state.updatedAt = new Date().toISOString();
    writePrivateJson(stateFile, state);
    pagesScanned += 1;
  }

  // Hydration is deliberately separate from feed progress. A request-budget
  // stop leaves a simple, durable handle cursor and never loses the harvested
  // thin contributor records.
  if (!state.current && hydrate !== 'none' && requestsUsed < maxRequests) {
    hydrated += await hydrateHarvestedMembers({ state, membersFile, members, buildId: snapshot.buildId, policy: hydrate, request, stateFile });
  }

  state.updatedAt = new Date().toISOString();
  writePrivateJson(stateFile, state);
  const rows = [...members.values()];
  return {
    group,
    pagesScanned,
    posts,
    source,
    map: mapResult.attempted
      ? {
        supported: mapResult.supported,
        total: mapResult.total ?? null,
        hydratedThisRun: mapResult.hydrated ?? 0,
        remaining: mapResult.remaining ?? null,
      }
      : { supported: null },
    usedFeedCrawl: shouldCrawlFeed,
    stoppedOnDeadline,
    resumeHint: stoppedOnDeadline
      ? 'Time-bounded batch returned a checkpoint. Call harvest_members again with the same arguments to continue from nextPage.'
      : undefined,
    discovered: Math.max(0, members.size - startingCount),
    full: rows.filter((row) => row.profileCompleteness !== 'thin').length,
    thin: rows.filter((row) => row.profileCompleteness === 'thin').length,
    hydrated,
    requestsUsed,
    requestsRemaining: Math.max(0, maxRequests - requestsUsed),
    refreshed,
    nextPage: state.nextPage,
    totalPages: state.totalPages || null,
    completed: state.completed === true,
    path: 'post-engagement',
  };
}

function newHarvestState(group) {
  return {
    version: 1,
    group,
    groupId: null,
    nextPage: 1,
    map: null,
    lastCompletedPage: 0,
    total: 0,
    totalPages: null,
    current: null,
    hydration: null,
    completed: false,
    updatedAt: new Date().toISOString(),
  };
}

function readHarvestState(file, group) {
  try {
    const state = JSON.parse(fs.readFileSync(file, 'utf8'));
    if (!state || state.version !== 1 || state.group !== group || !Number.isInteger(state.nextPage) || state.nextPage < 1) return null;
    return state;
  } catch {
    return null;
  }
}

function findFeedEnvelope(value, depth = 0) {
  if (!value || typeof value !== 'object' || depth > 6) return null;
  const obj = asObjectOrEmpty(value);
  const candidates = [obj.postTrees, obj.post_trees, obj.posts].filter(Array.isArray);
  for (const candidate of candidates) {
    const items = candidate
      .map((entry) => {
        const tree = asObjectOrEmpty(entry);
        return tree.post && typeof tree.post === 'object' ? tree.post : tree;
      })
      .filter((post) => textField(post, ['id', 'postId', 'post_id']));
    if (items.length) {
      // The Skool feed response reports `total` (post count) and has no
      // totalPages field at all. Defaulting to 1 made every harvest stop after
      // page 1 while reporting completed:true. Derive pages from the post
      // count instead, and only fall back to "one more page" when the total is
      // missing so pagination ends on an empty page rather than prematurely.
      const total = Math.max(0, numberField(obj, ['total', 'totalPosts', 'total_posts']) || items.length);
      const perPage = items.length || FEED_POSTS_PER_PAGE;
      const reported = numberField(obj, ['totalPages', 'total_pages', 'pages']);
      return {
        items,
        total,
        totalPages: Math.max(1, reported || Math.ceil(total / Math.max(1, perPage))),
      };
    }
  }
  for (const child of Object.values(obj)) {
    if (!child || typeof child !== 'object') continue;
    const found = findFeedEnvelope(child, depth + 1);
    if (found) return found;
  }
  return null;
}

function prepareHarvestPage(items, groupId, maxPerPost, collect) {
  const posts = items
    .map((post) => {
      const metadata = asObjectOrEmpty(asObjectOrEmpty(post).metadata);
      const poll = pollDefinition(metadata);
      // Skool reports engagement inside post.metadata, not on the post itself
      // (post has only id/name/metadata/user/... at the top level). Reading the
      // top level made every count 0, so no liker or commenter walk was ever
      // queued and a 10-page harvest spent exactly one request per page.
      const upvotes = Math.max(0, numberField(metadata, ['upvotes', 'upvoteCount', 'upvote_count', 'likes'])
        || numberField(post, ['upvotes', 'upvoteCount', 'upvote_count', 'likes']) || 0);
      const comments = Math.max(0, numberField(metadata, ['comments', 'commentCount', 'comment_count'])
        || numberField(post, ['comments', 'commentCount', 'comment_count']) || 0);
      const pollVotes = poll.entries.reduce((sum, entry) => sum + entry.count, 0);
      return { post, metadata, poll, upvotes, comments, engagement: pollVotes + upvotes + comments };
    })
    .sort((a, b) => b.engagement - a.engagement);
  const tasks = [];
  const postBudgets = {};
  for (const item of posts) {
    const postId = textField(item.post, ['id', 'postId', 'post_id']);
    if (!postId) continue;
    postBudgets[postId] = maxPerPost;
    collect(asObjectOrEmpty(item.post).user || asObjectOrEmpty(item.post).author, 'author', 'full');
    for (const contributor of arrayField(item.metadata, ['contributors'])) collect(contributor, 'contributor', 'thin');
    // No vote is ever cast. /polls/:id/option-users returns the complete voter
    // list on polls this account has never answered (option_index === -1) —
    // verified by walking two unanswered polls to exact counts (78/78 and
    // 170/170 across all four options). Only the Skool *UI* hides per-option
    // voters until you vote; the API has no such gate. Voting to unlock data
    // would write to a stranger's poll and skew its results for no benefit.
    for (const entry of item.poll.entries) {
      for (const preview of entry.users) collect(preview, 'poll_voter', 'full');
      if (item.poll.id && entry.count > 0) {
        tasks.push({ kind: 'poll', postId, pollId: item.poll.id, optionIndex: entry.index, offset: 0 });
      }
    }
    if (item.upvotes > 0) tasks.push({ kind: 'votes', postId, cursor: '' });
    if (item.comments > 0 && groupId) tasks.push({ kind: 'comments', postId, groupId, cursor: '', seenCursors: [] });
  }
  return { posts: posts.length, tasks, postBudgets };
}

function pollDefinition(metadata) {
  const pollData = objectFromJsonOrValue(metadata.pollData || metadata.poll_data);
  const poll = asObjectOrEmpty(metadata.poll);
  const id = textField(poll, ['id', 'pollId', 'poll_id']) || textField(metadata, ['pollId', 'poll_id']);
  const entries = arrayField(pollData, ['entries']).map((entry, index) => ({
    index,
    count: Math.max(0, numberField(entry, ['count', 'votes', 'vote_count']) || 0),
    users: usersFromJson(asObjectOrEmpty(entry).users),
  }));
  const optionIndex = numberField(pollData, ['optionIndex', 'option_index']);
  return { id: id || null, entries, optionIndex: Number.isInteger(optionIndex) ? optionIndex : null };
}

function objectFromJsonOrValue(value) {
  if (value && typeof value === 'object' && !Array.isArray(value)) return value;
  if (typeof value !== 'string' || !value.trim()) return {};
  try {
    const parsed = JSON.parse(value);
    return asObjectOrEmpty(parsed);
  } catch {
    return {};
  }
}

function usersFromJson(value) {
  if (Array.isArray(value)) return value;
  if (typeof value !== 'string' || !value.trim()) return [];
  try {
    const parsed = JSON.parse(value);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

async function processHarvestTasks({ state, request, collect, stateFile }) {
  const current = state.current;
  while (current.taskIndex < current.tasks.length) {
    const task = current.tasks[current.taskIndex];
    const remaining = Number(current.postBudgets?.[task.postId] || 0);
    if (remaining <= 0) {
      current.taskIndex += 1;
      writePrivateJson(stateFile, state);
      continue;
    }
    let payload;
    if (task.kind === 'poll') {
      payload = {
        method: 'GET',
        path: `/polls/${encodeURIComponent(task.pollId)}/option-users`,
        query: { idx: String(task.optionIndex), offset: String(task.offset), limit: String(Math.min(30, remaining)) },
      };
    } else if (task.kind === 'votes') {
      payload = {
        method: 'GET',
        path: `/posts/${encodeURIComponent(task.postId)}/vote-users`,
        query: { limit: String(Math.min(30, remaining)), tab: 'upvote', cursor: task.cursor || '' },
      };
    } else {
      payload = {
        method: 'GET',
        path: `/posts/${encodeURIComponent(task.postId)}/comments`,
        query: { 'group-id': task.groupId, limit: '10', ...(task.cursor ? { 'created-lt': task.cursor } : {}) },
      };
    }
    const response = await request(payload);
    if (!response) return false;
    const users = task.kind === 'comments'
      ? commentUsers(response.json)
      : arrayFromResponse(response.json, ['users', 'items', 'data']);
    const source = task.kind === 'poll' ? 'poll_voter' : task.kind === 'votes' ? 'liker' : 'commenter';
    for (const user of users) collect(user, source, 'full');
    current.postBudgets[task.postId] = Math.max(0, remaining - users.length);

    if (task.kind === 'poll') {
      if (responseHasMore(response.json) && users.length && current.postBudgets[task.postId] > 0) {
        task.offset += Number(payload.query.limit);
      } else {
        current.taskIndex += 1;
      }
    } else if (task.kind === 'votes') {
      if (responseHasMore(response.json) && users.length && current.postBudgets[task.postId] > 0) {
        const cursor = findDeepText(response.json, ['cursor']);
        if (!cursor || cursor === task.cursor) throw new SkoolError('harvest_pagination_stalled', `Skool returned a voter page for ${task.postId} without a new cursor.`);
        task.cursor = cursor;
      } else {
        current.taskIndex += 1;
      }
    } else {
      const cursor = findDeepText(response.json, ['last']);
      if (cursor && users.length && current.postBudgets[task.postId] > 0 && !task.seenCursors.includes(cursor)) {
        task.seenCursors.push(cursor);
        task.cursor = cursor;
      } else {
        current.taskIndex += 1;
      }
    }
    state.updatedAt = new Date().toISOString();
    writePrivateJson(stateFile, state);
  }
  return true;
}

function responseHasMore(value) {
  const root = asObjectOrEmpty(value);
  return root.has_more === true || root.hasMore === true || findObject(value, (entry) => entry.has_more === true || entry.hasMore === true) !== null;
}

function commentUsers(value) {
  const found = new Map();
  const walk = (entry, depth = 0) => {
    if (!entry || typeof entry !== 'object' || depth > 12) return;
    const row = asObjectOrEmpty(entry);
    const user = asObjectOrEmpty(row.user || row.author);
    const id = textField(user, ['id', 'userId', 'user_id']);
    if (id) found.set(id, user);
    for (const child of Object.values(row)) {
      if (Array.isArray(child)) child.forEach((item) => walk(item, depth + 1));
      else if (child && typeof child === 'object') walk(child, depth + 1);
    }
  };
  walk(value);
  return [...found.values()];
}

async function hydrateHarvestedMembers({ state, membersFile, members, buildId, policy, request, stateFile }) {
  const wanted = policy === 'all'
    ? [...members.values()]
    : [...members.values()].filter((row) => row.profileCompleteness === 'thin');
  const handles = wanted.map((row) => ({ userId: row.userId, handle: row.handle })).filter((row) => validHandle(row.handle));
  if (!state.hydration || state.hydration.policy !== policy) {
    state.hydration = { policy, handles, nextIndex: 0 };
  }
  let hydrated = 0;
  while (state.hydration.nextIndex < state.hydration.handles.length) {
    const target = state.hydration.handles[state.hydration.nextIndex];
    const response = await request({ method: 'GET', path: `/_next/data/${encodeURIComponent(buildId)}/%40${encodeURIComponent(target.handle)}.json` });
    if (!response) break;
    const profile = findProfileById(response.json, target.userId);
    if (profile) {
      const previous = members.get(target.userId);
      const result = upsertMemberRows(membersFile, members, [normalizeMember(profile, { source: 'hydrated', completeness: 'full', groupId: state.groupId || null })].filter(Boolean));
      if (previous?.profileCompleteness === 'thin' && result.upgraded) hydrated += 1;
    }
    state.hydration.nextIndex += 1;
    state.updatedAt = new Date().toISOString();
    writePrivateJson(stateFile, state);
  }
  if (state.hydration.nextIndex >= state.hydration.handles.length) state.hydration = null;
  return hydrated;
}

function validHandle(value) {
  return typeof value === 'string' && /^[A-Za-z0-9][A-Za-z0-9_-]{0,159}$/.test(value);
}

function findProfileById(value, userId) {
  return findObject(value, (entry) => textField(entry, ['id', 'userId', 'user_id']) === userId && Boolean(entry.metadata || entry.firstName || entry.first_name));
}

function listMembers(args) {
  const group = requiredGroup(args.group);
  const rows = readRows(path.join(groupDirectory(group), 'members.jsonl'));
  const bioMatch = optionalText(args.bioMatches, 160).toLocaleLowerCase();
  const location = optionalText(args.location, 160).toLocaleLowerCase();
  const role = optionalText(args.role, 64).toLocaleLowerCase();
  const contacted = args.notContacted === true ? new Set(readJsonLines(groupFile(group, 'outreach.jsonl')).map((row) => row?.userId).filter(Boolean)) : null;
  const joinedAfter = optionalTimestamp(args.joinedAfter);
  const hasChannel = args.hasChannel === undefined ? null : requiredEnum(args.hasChannel, MEMBER_CHANNELS, 'hasChannel');
  const minLinkCount = args.minLinkCount === undefined ? 0 : boundedInteger(args.minLinkCount, 1, MEMBER_CHANNELS.length, 1);
  const engagement = args.engagement === undefined ? null : requiredEnum(args.engagement, MEMBER_SOURCES, 'engagement');
  const limit = boundedInteger(args.limit, 1, MAX_ROWS_PER_RESULT, 30);
  const offset = boundedInteger(args.offset, 0, 1_000_000, 0);
  const items = rows.filter((row) => {
    if (args.hasLinkedin !== undefined && Boolean(row.linkedin) !== args.hasLinkedin) return false;
    if (args.hasFacebook !== undefined && Boolean(row.facebook) !== args.hasFacebook) return false;
    if (hasChannel && !row[hasChannel]) return false;
    if (args.hasAnySocial !== undefined && Boolean(row.linkedin || row.facebook || row.instagram || row.twitter || row.youtube) !== args.hasAnySocial) return false;
    if (minLinkCount && memberLinkCount(row) < minLinkCount) return false;
    if (engagement && !memberSources(row).includes(engagement)) return false;
    if (bioMatch && !String(row.bio || '').toLocaleLowerCase().includes(bioMatch)) return false;
    if (location && !String(row.location || '').toLocaleLowerCase().includes(location)) return false;
    if (role && String(row.role || '').toLocaleLowerCase() !== role) return false;
    if (joinedAfter && (!row.joinedAt || Date.parse(row.joinedAt) < joinedAfter)) return false;
    if (contacted?.has(row.userId)) return false;
    return true;
  });
  return {
    group,
    total: items.length,
    offset,
    items: items.slice(offset, offset + limit),
  };
}

function exportMembersCsv(args) {
  const group = requiredGroup(args.group);
  const includeEmail = args.includeEmail === true;
  const requestedIds = Array.isArray(args.userIds)
    ? new Set(requiredStringArray(args.userIds, 1, MAX_ROWS_PER_RESULT, 'userIds'))
    : null;
  const rows = readRows(groupFile(group, 'members.jsonl')).filter((row) => !requestedIds || requestedIds.has(row.userId));
  if (!rows.length) throw new SkoolError('roster_empty', 'Export members before creating a CSV.');
  const enrichment = new Map();
  for (const record of readJsonLines(groupFile(group, 'enrichment.jsonl'))) {
    if (!record || record.state !== 'matched' || typeof record.userId !== 'string' || typeof record.platform !== 'string') continue;
    enrichment.set(`${record.userId}:${record.platform}`, record.url || null);
  }
  const headers = [
    'userId', 'groupId', 'handle', 'name', 'bio', 'location', 'linkedin', 'facebook', 'instagram', 'twitter', 'youtube', 'website', 'bioUrls',
    'confirmedLinkedin', 'confirmedFacebook', 'sources', 'profileCompleteness', 'role', 'timeZone', 'online', 'lastOffline', 'joinedAt',
    ...(includeEmail ? ['email'] : []),
  ];
  const selected = args.confirmedSocialOnly === true
    ? rows.filter((row) => enrichment.get(`${row.userId}:linkedin`) || enrichment.get(`${row.userId}:facebook`))
    : rows;
  if (!selected.length) throw new SkoolError('csv_empty', 'No selected member has a confirmed social profile.');
  const csvRows = selected.map((row) => {
    const values = [
      row.userId, row.groupId, row.handle, row.name, row.bio, row.location, row.linkedin, row.facebook, row.instagram, row.twitter, row.youtube, row.website, (row.bioUrls || []).join(' '),
      enrichment.get(`${row.userId}:linkedin`) || null, enrichment.get(`${row.userId}:facebook`) || null,
      memberSources(row).join('|'), row.profileCompleteness || 'full', row.role, row.timeZone, row.online === true, row.lastOffline, row.joinedAt,
      ...(includeEmail ? [row.email || null] : []),
    ];
    return values.map(csvCell).join(',');
  });
  const file = groupFile(group, 'members.csv');
  ensurePrivateDirectory(path.dirname(file));
  fs.writeFileSync(file, `${headers.join(',')}\n${csvRows.join('\n')}\n`, { encoding: 'utf8', mode: 0o600 });
  try { fs.chmodSync(file, 0o600); } catch { /* best effort */ }
  return {
    group,
    rows: selected.length,
    includeEmail,
    confirmedSocialOnly: args.confirmedSocialOnly === true,
    // The renderer recognizes this narrow, fixed artifact scheme and resolves
    // it through Cortex's safe per-group download route. Never expose the
    // private absolute state path or emit a sandbox: filesystem URI.
    downloadUrl: includeEmail ? null : `cortex-download://skool-members?group=${encodeURIComponent(group)}`,
    downloadUnavailableReason: includeEmail
      ? 'Re-run the export without includeEmail to create a downloadable CSV.'
      : null,
    columns: headers,
  };
}

function csvCell(value) {
  const text = value === null || value === undefined ? '' : String(value);
  return /[",\n\r]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text;
}

function enrichMembers(args) {
  const group = requiredGroup(args.group);
  const requestedIds = Array.isArray(args.userIds)
    ? new Set(args.userIds.filter((id) => typeof id === 'string' && id.length <= 128))
    : null;
  const platforms = Array.isArray(args.platforms) && args.platforms.length
    ? args.platforms.filter((platform) => platform === 'linkedin' || platform === 'facebook')
    : ['linkedin', 'facebook'];
  if (!platforms.length) throw new SkoolError('invalid_arguments', 'platforms must contain linkedin and/or facebook.');
  const tiers = Array.isArray(args.tiers) && args.tiers.length
    ? args.tiers.filter((tier) => tier === 0 || tier === 1 || tier === 2)
    : [0, 1, 2];
  if (!tiers.length) throw new SkoolError('invalid_arguments', 'tiers must contain 0, 1, and/or 2.');
  const useWebSearch = args.useWebSearch !== false;
  const limit = boundedInteger(args.limit, 1, 40, 10);
  const rows = readRows(path.join(groupDirectory(group), 'members.jsonl'))
    .filter((row) => !requestedIds || requestedIds.has(row.userId));
  if (requestedIds && rows.length !== requestedIds.size) {
    throw new SkoolError('members_not_found', 'One or more requested members are not in the local roster. Export or list the group first.');
  }

  const directProfiles = [];
  const webSearches = [];
  const browserSearches = [];
  const records = [];
  for (const row of rows) {
    for (const platform of platforms) {
      const directUrl = platform === 'linkedin' ? row.linkedin : row.facebook;
      if (tiers.includes(0) && directUrl) {
        const match = {
          userId: row.userId,
          name: row.name,
          handle: row.handle,
          platform,
          url: directUrl,
          confidence: 1,
          source: 'skool-profile',
          state: 'matched',
          resolvedAt: new Date().toISOString(),
        };
        directProfiles.push(match);
        records.push(match);
        continue;
      }
      if (tiers.includes(1) && useWebSearch && webSearches.length < limit) {
        webSearches.push(publicSearchFor(row, platform));
        continue;
      }
      if (tiers.includes(2) && browserSearches.length < limit) {
        browserSearches.push(browserSearchFor(row, platform));
      }
    }
  }
  for (const record of records) appendPrivateJsonLine(groupFile(group, 'enrichment.jsonl'), record);
  return {
    group,
    attempted: directProfiles.length + webSearches.length + browserSearches.length,
    directProfiles,
    webSearches,
    browserSearches,
    matched: directProfiles.length,
    needsConfirmation: 0,
    unresolved: webSearches.length + browserSearches.length,
    budgetRemaining: Math.max(0, 40 - dailyUsageCount('browser_search')),
    note: browserSearches.length
      ? 'Tier 2 search URLs are bounded by the persistent 40/day budget. Open only a provided official-platform search-results URL with Cortex Internal Browser; do not open profiles or act on candidates. Record an identity only with confirm_identity after review.'
      : webSearches.length
        ? 'Tier 1 public-search queries were prepared before any logged-in platform search. Parse candidate URLs only; a candidate remains unconfirmed until confirm_identity.'
        : 'All requested platform links were already published on the Skool profiles.',
  };
}

function publicSearchFor(row, platform) {
  const query = `"${row.name}" site:${platform === 'linkedin' ? 'linkedin.com/in' : 'facebook.com'} ${[keyBioTerms(row.bio), row.location].filter(Boolean).join(' ')}`.slice(0, 360);
  return {
    userId: row.userId,
    name: row.name,
    handle: row.handle,
    platform,
    query,
    source: 'public-web-search',
    confidence: 0,
    evidence: { bio: row.bio, location: row.location || null },
  };
}

function browserSearchFor(row, platform) {
  const searchText = [row.name, keyBioTerms(row.bio), row.location].filter(Boolean).join(' ').slice(0, 280);
  const url = platform === 'linkedin'
    ? `https://www.linkedin.com/search/results/people/?keywords=${encodeURIComponent(searchText)}`
    : `https://www.facebook.com/search/people/?q=${encodeURIComponent(searchText)}`;
  return {
    userId: row.userId,
    name: row.name,
    handle: row.handle,
    platform,
    searchText,
    url,
    source: 'prepared-browser-search',
    confidence: 0,
    evidence: { bio: row.bio, location: row.location || null },
  };
}

function enrichmentStatus(args) {
  const group = requiredGroup(args.group);
  const rows = readJsonLines(groupFile(group, 'enrichment.jsonl'));
  const counts = { matched: 0, needsConfirmation: 0, unresolved: 0, rejected: 0 };
  for (const row of rows) {
    if (row?.state === 'matched') counts.matched += 1;
    else if (row?.state === 'needs_confirmation') counts.needsConfirmation += 1;
    else if (row?.state === 'rejected') counts.rejected += 1;
    else counts.unresolved += 1;
  }
  const latestByIdentity = new Map();
  for (const row of rows) {
    if (row && typeof row.userId === 'string' && typeof row.platform === 'string') latestByIdentity.set(`${row.userId}:${row.platform}`, row);
  }
  const fresh = [...latestByIdentity.values()].filter((row) => !row.resolvedAt || Date.now() - Date.parse(row.resolvedAt) <= ENRICHMENT_RETENTION_MS).length;
  return { group, ...counts, fresh, browserSearchBudgetRemaining: Math.max(0, 40 - dailyUsageCount('browser_search')), browserSearchCircuitOpen: false };
}

function confirmIdentity(args) {
  const group = requiredGroup(args.group);
  const userId = requiredText(args.userId, 128, 'userId');
  const platform = requiredEnum(args.platform, ['linkedin', 'facebook'], 'platform');
  const rejected = args.reject === true;
  const url = rejected ? null : socialUrl(requiredText(args.url, 2_048, 'url'), platform);
  if (!rejected && !url) throw new SkoolError('invalid_arguments', `url must be a valid ${platform} profile URL.`);
  const member = readRows(groupFile(group, 'members.jsonl')).find((row) => row.userId === userId);
  if (!member) throw new SkoolError('member_not_found', 'Export the member before confirming an identity.');
  const record = {
    userId,
    handle: member.handle,
    platform,
    url,
    confidence: rejected ? 0 : 1,
    source: 'user-confirmed',
    state: rejected ? 'rejected' : 'matched',
    resolvedAt: new Date().toISOString(),
  };
  appendPrivateJsonLine(groupFile(group, 'enrichment.jsonl'), record);
  return record;
}

async function groupBrief(args) {
  const group = requiredGroup(args.group);
  const sample = boundedInteger(args.postSample, 1, 50, 12);
  const snapshot = await readGroupSnapshot(group);
  const feed = await skoolRequest({
    method: 'GET',
    path: `/_next/data/${encodeURIComponent(snapshot.buildId)}/${group}.json`,
    query: { group },
  });
  const leaderboard = await skoolRequest({
    method: 'GET',
    path: `/_next/data/${encodeURIComponent(snapshot.buildId)}/${group}/-/leaderboards.json`,
    query: { group },
  });
  const level = levelFromSnapshot(snapshot, leaderboard.json);
  const posts = extractPosts(feed.json).slice(0, sample);
  const categories = arrayStrings(snapshot.metadata, ['categories', 'labels', 'postLabels']);
  const patterns = postPatterns(posts);
  const selfHistory = latestRowsByKey(readJsonLines(groupFile(group, 'posts.jsonl')), 'postId')
    .map((row) => ({ postId: row.postId, label: row.label || null, title: row.title || null, upvotes: Number(row.upvotes || 0), comments: Number(row.comments || 0), state: row.state || null, at: row.at || null }))
    .slice(-30);
  const brief = {
    group,
    groupId: snapshot.groupId,
    name: textField(snapshot.group, ['displayName', 'display_name', 'name']) || group,
    description: truncate(textField(snapshot.metadata, ['description']), 4_000),
    rules: truncate(textField(snapshot.metadata, ['rules', 'guidelines']), 4_000),
    categories,
    minChatLevel: level.minChatLevel,
    myLevel: level.myLevel,
    points: level.points,
    pointsToNext: level.pointsToNext,
    chatUnlocked: level.chatUnlocked,
    topPosts: [...posts].sort((a, b) => b.upvotes - a.upvotes).slice(0, Math.min(8, posts.length)),
    recentPosts: posts,
    patterns,
    selfHistory,
    refreshedAt: new Date().toISOString(),
  };
  writePrivateJson(groupFile(group, 'brief.json'), brief);
  return brief;
}

async function levelStatus(args) {
  const group = requiredGroup(args.group);
  const snapshot = await readGroupSnapshot(group);
  const leaderboard = await skoolRequest({
    method: 'GET',
    path: `/_next/data/${encodeURIComponent(snapshot.buildId)}/${group}/-/leaderboards.json`,
    query: { group },
  });
  return levelFromSnapshot(snapshot, leaderboard.json);
}

async function draftPost(args) {
  const group = requiredGroup(args.group);
  const brief = readPrivateJson(groupFile(group, 'brief.json')) || await groupBrief({ group });
  const angle = optionalText(args.angle, 800) || 'a practical question about the community topic';
  const label = optionalText(args.label, 80) || brief.categories?.[0] || null;
  if (brief.categories?.length && label && !brief.categories.includes(label)) {
    throw new SkoolError('invalid_label', 'Choose a label observed in the group brief.');
  }
  const count = boundedInteger(args.count, 1, 3, 1);
  const title = `Question: ${truncate(angle, 180)}`;
  const content = `I’m exploring ${angle}. What approach has been most useful for you, and what would you avoid if you started again?`;
  validateLevelingText(title, content, 'post');
  return Array.from({ length: count }, (_, index) => ({
    title: index ? `${title} (${index + 1})` : title,
    content,
    label,
    rationale: 'Uses a specific, discussion-oriented question and an observed group label without links or promotion.',
    predictedFit: brief.patterns?.questionOpeners ? 'question-shaped posts are present in the observed feed' : 'requires user review against the group brief',
  }));
}

async function publishPost(args) {
  const group = requiredGroup(args.group);
  const title = requiredText(args.title, 240, 'title');
  const content = requiredText(args.content, 12_000, 'content');
  const label = optionalText(args.label, 80);
  validateLevelingText(title, content, 'post');
  const brief = readPrivateJson(groupFile(group, 'brief.json')) || await groupBrief({ group });
  if (brief.categories?.length && label && !brief.categories.includes(label)) throw new SkoolError('invalid_label', 'Post label is not in the cached group brief.');
  assertActionAvailable(group, 'post');
  const request = {
    method: 'POST',
    path: '/posts',
    query: { notify: String(args.notify === true), follow: String(args.follow === true) },
    body: postBody({ groupId: brief.groupId || groupStateGroupId(group), title, content, labels: label ? [label] : [], rootId: null, parentId: null }),
  };
  if (args.dryRun === true) return dryRunResult(group, 'post', request);
  const response = await skoolRequest(request);
  const postId = extractId(response.json) || null;
  const record = { postId, title, content, label: label || null, state: 'published', at: new Date().toISOString(), upvotes: 0 };
  appendPrivateJsonLine(groupFile(group, 'posts.jsonl'), record);
  recordUsage(group, 'post');
  return { group, postId, published: true };
}

async function draftComment(args) {
  const group = requiredGroup(args.group);
  const postId = requiredText(args.postId, 160, 'postId');
  const response = await skoolRequest({ method: 'GET', path: `/posts/${encodeURIComponent(postId)}` });
  const post = normalizePost(firstPost(response.json) || response.json);
  const topic = truncate(post.content || post.title || 'the post', 220);
  return { group, postId, content: `Your point about ${topic} stood out to me. What constraint mattered most when you applied it?`, needsUserInput: false };
}

async function publishComment(args) {
  return publishPostLike(args, 'comment');
}

async function draftReply(args) {
  const group = requiredGroup(args.group);
  const postId = requiredText(args.postId, 160, 'postId');
  const commentId = requiredText(args.commentId, 160, 'commentId');
  const response = await skoolRequest({ method: 'GET', path: `/posts/${encodeURIComponent(postId)}/comments`, query: { limit: '100' } });
  const comment = extractPosts(response.json).find((item) => item.id === commentId);
  if (!comment) throw new SkoolError('comment_not_found', 'The requested comment was not found on this post.');
  return { group, postId, commentId, content: `Thanks for raising “${truncate(comment.content, 160)}”. I’d focus on the trade-offs in your specific context before choosing an approach.`, needsUserInput: false };
}

async function publishReply(args) {
  return publishPostLike(args, 'reply');
}

async function publishPostLike(args, kind) {
  const group = requiredGroup(args.group);
  const postId = requiredText(args.postId, 160, 'postId');
  const content = requiredText(args.content, 12_000, 'content');
  const parentId = kind === 'reply' ? requiredText(args.commentId, 160, 'commentId') : null;
  validateLevelingText('', content, kind);
  assertActionAvailable(group, kind);
  if (kind === 'reply') {
    const response = await skoolRequest({ method: 'GET', path: `/posts/${encodeURIComponent(postId)}/comments`, query: { limit: '100' } });
    const comment = extractPosts(response.json).find((item) => item.id === parentId);
    if (!comment) throw new SkoolError('comment_not_found', 'The requested comment was not found on this post.');
    validateReplySpecificity(content, comment.content);
  }
  const groupId = groupStateGroupId(group);
  const request = {
    method: 'POST', path: '/posts', query: { notify: 'false', follow: 'false' },
    body: postBody({ groupId, title: null, content, labels: [], rootId: postId, parentId }),
  };
  if (args.dryRun === true) return dryRunResult(group, kind, request);
  const response = await skoolRequest(request);
  const record = { postId: extractId(response.json) || null, rootId: postId, parentId, content, state: 'published', at: new Date().toISOString() };
  appendPrivateJsonLine(groupFile(group, kind === 'reply' ? 'replies.jsonl' : 'comments.jsonl'), record);
  recordUsage(group, kind);
  return { group, postId: record.postId, published: true, kind };
}

async function selectTargets(args) {
  const group = requiredGroup(args.group);
  const limit = boundedInteger(args.limit, 1, MAX_ROWS_PER_RESULT, 20);
  const rows = readRows(groupFile(group, 'members.jsonl'));
  const contacted = new Set(readJsonLines(groupFile(group, 'outreach.jsonl')).map((row) => row?.userId).filter(Boolean));
  const blockedResponse = await skoolRequest({ method: 'GET', path: '/self/chat-blocked-users' });
  const blocked = new Set(extractUsers(blockedResponse.json).map((row) => textField(row, ['id', 'userId'])).filter(Boolean));
  const now = Date.now();
  const candidates = rows.filter((row) => {
    if (!row.userId || !row.groupId || contacted.has(row.userId) || blocked.has(row.userId)) return false;
    if (args.includeStaff !== true && /admin|moderator|owner/i.test(String(row.role || ''))) return false;
    if (!row.bio || String(row.bio).trim().length < 12) return false;
    if (args.includeNew !== true && row.joinedAt && now - Date.parse(row.joinedAt) < 24 * 60 * 60_000) return false;
    return true;
  });
  const items = candidates.slice(0, limit).map((row) => safeTarget(row));
  return { group, eligible: candidates.length, excluded: rows.length - candidates.length, items };
}

function draftMessages(args) {
  const group = requiredGroup(args.group);
  const userIds = requiredStringArray(args.userIds, 1, MAX_ROWS_PER_RESULT, 'userIds');
  const goal = requiredText(args.goal, 500, 'goal');
  const tone = optionalText(args.tone, 80) || 'warm and concise';
  const template = optionalText(args.template, 80) || 'bio-intro-v1';
  const rows = readRows(groupFile(group, 'members.jsonl'));
  const existing = new Set(readJsonLines(groupFile(group, 'outreach.jsonl')).map((row) => row?.userId).filter(Boolean));
  const drafts = [];
  for (const userId of userIds) {
    if (existing.has(userId)) throw new SkoolError('already_contacted', `Member ${userId} already has an outreach ledger record.`);
    const row = rows.find((candidate) => candidate.userId === userId);
    if (!row || !row.groupId) throw new SkoolError('member_not_found', `Member ${userId} is not in the exported roster.`);
    const bioTerm = keyBioTerms(row.bio).split(' ')[0];
    if (!bioTerm) throw new SkoolError('missing_personalization', `Member ${userId} has no usable bio detail for a first message.`);
    const content = `Hi ${firstName(row.name)} — your note about ${bioTerm} caught my attention. I’m exploring ${goal}. Would you be open to sharing what has worked for you?`;
    validateOutreachText(content, row.bio);
    const record = {
      userId: row.userId, handle: row.handle, groupId: row.groupId, state: 'queued', template, content,
      personalization: { bioTerm, identity: confirmedIdentityLabel(group, row.userId) }, tone, at: new Date().toISOString(), error: null,
    };
    appendPrivateJsonLine(groupFile(group, 'outreach.jsonl'), record);
    existing.add(userId);
    drafts.push(record);
  }
  return { group, queued: drafts.length, drafts };
}

function listQueue(args) {
  const group = requiredGroup(args.group);
  const limit = boundedInteger(args.limit, 1, MAX_ROWS_PER_RESULT, 30);
  const queue = latestRowsByKey(readJsonLines(groupFile(group, 'outreach.jsonl')), 'userId')
    .filter((row) => row.state === 'queued')
    .slice(0, limit);
  return { group, queued: queue.length, items: queue };
}

async function sendQueued(args) {
  const group = requiredGroup(args.group);
  await assertOutreachEnabled();
  const max = boundedInteger(args.max, 1, 20, 1);
  const status = await levelStatus({ group });
  if (!status.chatUnlocked) throw new SkoolError('chat_locked', `Chat is locked for this group. ${status.gapToChat === null ? 'Level could not be verified.' : `${status.gapToChat} level(s) remain.`}`);
  const campaign = readCampaign(group);
  if (campaign?.pausedReason || campaign?.outreachPaused) throw new SkoolError('outreach_paused', 'Outreach is paused for this campaign.');
  assertOutreachHealth(group);
  const rows = readRows(groupFile(group, 'members.jsonl'));
  const blockedResponse = await skoolRequest({ method: 'GET', path: '/self/chat-blocked-users' });
  const blocked = new Set(extractUsers(blockedResponse.json).map((row) => textField(row, ['id', 'userId'])).filter(Boolean));
  const latest = latestRowsByKey(readJsonLines(groupFile(group, 'outreach.jsonl')), 'userId');
  const queued = latest.filter((row) => row.state === 'queued').slice(0, max);
  const sent = [];
  const deferred = [];
  for (const draft of queued) {
    await assertOutreachEnabled();
    const currentCampaign = readCampaign(group);
    if (currentCampaign?.pausedReason || currentCampaign?.outreachPaused) break;
    const member = rows.find((row) => row.userId === draft.userId);
    if (!member || isQuietHour(member.timeZone)) { deferred.push(draft.userId); continue; }
    if (blocked.has(member.userId)) {
      appendPrivateJsonLine(groupFile(group, 'outreach.jsonl'), { ...draft, state: 'blocked', at: new Date().toISOString(), error: 'platform_block_list' });
      deferred.push(draft.userId);
      continue;
    }
    if (!assertActionAvailable(group, 'send', { soft: true })) break;
    const queuedRecord = { ...draft, state: 'requested', at: new Date().toISOString() };
    const requestPayload = { method: 'POST', path: `/users/${encodeURIComponent(member.userId)}/chat-request`, query: { g: member.groupId } };
    if (args.dryRun === true) {
      appendPrivateJsonLine(groupFile(group, 'dry-run.jsonl'), { kind: 'send', userId: member.userId, requests: [requestPayload, { method: 'POST', path: '/channels/:channelId/messages', body: { content: draft.content, attachments: [], video_ids: [] } }], dryRun: true, at: new Date().toISOString() });
      sent.push({ userId: member.userId, dryRun: true, request: requestPayload });
      continue;
    }
    appendPrivateJsonLine(groupFile(group, 'outreach.jsonl'), queuedRecord);
    try {
      const request = await skoolRequest(requestPayload);
      const channelId = extractId(request.json) || textField(request.json, ['channelId']);
      if (!channelId || hasPriorMessages(request.json)) {
        appendPrivateJsonLine(groupFile(group, 'outreach.jsonl'), { ...queuedRecord, state: 'skipped', channelId: channelId || null, at: new Date().toISOString() });
        continue;
      }
      await skoolRequest({ method: 'POST', path: `/channels/${encodeURIComponent(channelId)}/messages`, query: { ct: 'web' }, body: { content: draft.content, attachments: [], video_ids: [] } });
      appendPrivateJsonLine(groupFile(group, 'outreach.jsonl'), { ...queuedRecord, state: 'sent', channelId, at: new Date().toISOString() });
      recordUsage(group, 'send');
      sent.push({ userId: member.userId, channelId });
    } catch (error) {
      const message = error instanceof Error ? error.message : 'request_failed';
      appendPrivateJsonLine(groupFile(group, 'outreach.jsonl'), { ...queuedRecord, state: 'failed', at: new Date().toISOString(), error: message });
      pauseCampaign(group, error instanceof SkoolError && error.code === 'skool_signed_out' ? 'skool_signed_out' : 'send_failure');
      throw error;
    }
  }
  return { group, sent, deferred, chatUnlocked: true };
}

function pauseOutreach(args) {
  const group = args.group === undefined ? null : requiredGroup(args.group);
  const groups = group ? [group] : groupDirectories();
  for (const slug of groups) pauseCampaign(slug, 'user');
  return { paused: groups };
}

async function listConversations(args) {
  const query = { offset: String(boundedInteger(args.offset, 0, 10_000, 0)), limit: String(boundedInteger(args.limit, 1, 100, 30)), ...(args.unreadOnly === true ? { 'unread-only': 'true' } : {}) };
  const response = await skoolRequest({ method: 'GET', path: '/self/chat-channels', query });
  return { items: extractUsers(response.json).map((row) => ({ id: textField(row, ['id', 'channelId']), title: textField(row, ['name', 'title']), unread: row.unread === true })) };
}

async function readConversation(args) {
  const channelId = requiredText(args.channelId, 160, 'channelId');
  const response = await skoolRequest({ method: 'GET', path: `/channels/${encodeURIComponent(channelId)}/messages`, query: { before: '', after: '', msg: '', 'no-msg': 'false' } });
  const messages = extractPosts(response.json).map((row) => ({ id: row.id, content: row.content, at: row.at, author: row.author }));
  for (const group of groupDirectories()) {
    const latest = latestRowsByKey(readJsonLines(groupFile(group, 'outreach.jsonl')), 'userId');
    for (const row of latest) if (row.channelId === channelId && row.state === 'sent') appendPrivateJsonLine(groupFile(group, 'outreach.jsonl'), { ...row, state: 'replied', at: new Date().toISOString() });
  }
  return { channelId, messages, untrusted: true };
}

async function pollNotifications(args) {
  const group = args.group === undefined ? null : requiredGroup(args.group);
  const campaign = group ? readCampaign(group) : null;
  const query = {
    limit: String(boundedInteger(args.limit, 1, 100, 50)),
    type: 'all',
    ...(group ? { group } : {}),
    ...(optionalText(args.since, 80) ? { cursor: optionalText(args.since, 80) } : campaign?.notificationCursor ? { cursor: campaign.notificationCursor } : {}),
  };
  const response = await skoolRequest({ method: 'GET', path: '/self/notifications', query });
  const root = asObjectOrEmpty(response.json);
  const messages = Array.isArray(root.messages) ? root.messages : [];
  const allEvents = messages.map((message) => ({
    id: textField(message, ['id']), action: textField(message, ['action']), groupId: textField(message, ['group_id', 'groupId']) || null,
    postId: textField(asObjectOrEmpty(message.metadata), ['post_id', 'postId']) || null,
    commentId: textField(asObjectOrEmpty(message.metadata), ['comment_id', 'commentId']) || null,
    userId: textField(message, ['user_id', 'userId']) || null, unread: message.unread === true,
    at: textField(message, ['created_at', 'createdAt']) || null,
  }));
  const seen = group ? new Set(readJsonLines(groupFile(group, 'notifications.jsonl')).map((event) => event?.id).filter(Boolean)) : new Set();
  const events = allEvents.filter((event) => event.id && !seen.has(event.id));
  for (const event of events) {
    if (group) appendPrivateJsonLine(groupFile(group, 'notifications.jsonl'), { ...event, handledAt: new Date().toISOString() });
    if (event.action && /chat.*message|message.*chat/i.test(event.action) && event.groupId) {
      markConversationReply(event.groupId, event.userId);
    } else if (group && event.action && /comment|reply/i.test(event.action) && event.postId && event.commentId) {
      appendPrivateJsonLine(groupFile(group, 'reply-queue.jsonl'), { ...event, state: 'queued', at: new Date().toISOString() });
    }
  }
  const cursor = textField(root, ['cursor']) || null;
  if (group) updateCampaign(group, (current) => ({ ...current, notificationCursor: cursor, lastNotificationsAt: new Date().toISOString() }));
  return { events, cursor };
}

async function campaignTick(args) {
  const group = requiredGroup(args.group);
  const dryRun = args.dryRun === true;
  let campaign = readCampaign(group) || newCampaign(group);
  if (campaign.pausedReason || campaign.outreachPaused) return { group, state: 'paused', action: 'none', reason: campaign.pausedReason || 'user' };
  try {
    compactOutreachLedger(group);
    if (campaign.state === 'assessing') pruneExpiredRoster(group);
    const notifications = await pollNotifications({ group, limit: 50 });
    const feedback = await refreshPostFeedback(group);
    const status = await levelStatus({ group });
    if (feedback.moderationPause) return { group, state: 'paused', action: 'halted_for_moderation', notifications, feedback };
    if (campaign.state === 'assessing') {
      await groupBrief({ group });
      campaign = transitionCampaign(group, campaign, status.chatUnlocked ? 'gate_cleared' : 'earning_points', 'brief completed');
      return { group, state: campaign.state, action: 'assessed', dryRun, notifications, feedback };
    }
    if (campaign.state === 'earning_points') {
      if (status.chatUnlocked) {
        campaign = transitionCampaign(group, campaign, 'gate_cleared', 'chat gate cleared');
        return { group, state: campaign.state, action: 'gate_cleared', dryRun, notifications, feedback };
      }
      if (!assertActionAvailable(group, 'post', { soft: true })) return { group, state: campaign.state, action: 'wait_for_post_cap_or_pacing', dryRun, notifications, feedback };
      const drafts = await draftPost({ group, angle: optionalText(args.angle, 800) || 'a practical community question' });
      const draft = drafts[0];
      const result = await publishPost({ group, ...draft, dryRun });
      campaign = transitionCampaign(group, campaign, 'earning_points', dryRun ? 'post dry run' : 'leveling post published');
      return { group, state: campaign.state, action: dryRun ? 'would_publish_post' : 'published_post', result, notifications, feedback };
    }
    if (campaign.state === 'gate_cleared') {
      const roster = await exportMembers({ group, maxPages: boundedInteger(args.maxPages, 1, MAX_PAGES_PER_RUN, 1) });
      const targets = await selectTargets({ group, limit: boundedInteger(args.limit, 1, 20, 5) });
      campaign = transitionCampaign(group, campaign, targets.items.length ? 'outreach_active' : 'exhausted', 'roster refreshed and target availability checked');
      return { group, state: campaign.state, action: 'prepared_outreach', roster, targets, notifications, feedback };
    }
    if (campaign.state === 'outreach_active') {
      if (!status.chatUnlocked) {
        campaign = transitionCampaign(group, campaign, 'earning_points', 'chat gate no longer cleared');
        return { group, state: campaign.state, action: 'halted_for_level_drop', notifications, feedback };
      }
      const result = await sendQueued({ group, max: boundedInteger(args.max, 1, 20, 1), dryRun });
      return { group, state: campaign.state, action: dryRun ? 'would_send' : 'sent_queued', result, notifications, feedback };
    }
    return { group, state: campaign.state, action: 'none', notifications, feedback };
  } catch (error) {
    if (error instanceof SkoolError && error.code === 'skool_signed_out') pauseCampaign(group, 'skool_signed_out');
    throw error;
  }
}

function campaignStatus(args) {
  const requested = args.group === undefined ? groupDirectories() : [requiredGroup(args.group)];
  return { campaigns: requested.map((group) => {
    const campaign = readCampaign(group) || newCampaign(group);
    return { group, state: campaign.state, points: campaign.points ?? null, gapToChat: campaign.gapToChat ?? null, pausedReason: campaign.pausedReason || null, history: (campaign.history || []).slice(-3), caps: usageSummary(group) };
  }) };
}

function pruneExpiredRoster(group) {
  const rows = readRows(groupFile(group, 'members.jsonl'));
  const state = readState(groupFile(group, 'state.json'), group);
  const exportedAt = Date.parse(state?.updatedAt || state?.startedAt || '');
  if (!Number.isFinite(exportedAt) || Date.now() - exportedAt <= ROSTER_RETENTION_MS) return { removed: 0, expired: false };
  for (const name of ['members.jsonl', 'state.json', 'harvest-state.json', 'enrichment.jsonl', 'brief.json']) {
    try { fs.unlinkSync(groupFile(group, name)); } catch (error) { if (error?.code !== 'ENOENT') throw error; }
  }
  return { removed: rows.length, expired: true };
}

function compactOutreachLedger(group) {
  const file = groupFile(group, 'outreach.jsonl');
  const rows = readJsonLines(file);
  const cutoff = Date.now() - ROSTER_RETENTION_MS;
  let changed = false;
  const compacted = rows.map((row) => {
    if (!row || !row.content || Date.parse(row.at || '') >= cutoff) return row;
    changed = true;
    const { content, personalization, ...retained } = row;
    return { ...retained, retainedAfterContentExpiry: true };
  });
  if (!changed) return { compacted: 0 };
  ensurePrivateDirectory(path.dirname(file));
  fs.writeFileSync(file, `${compacted.map((row) => JSON.stringify(row)).join('\n')}\n`, { encoding: 'utf8', mode: 0o600 });
  try { fs.chmodSync(file, 0o600); } catch { /* best effort */ }
  return { compacted: rows.length - compacted.filter((row) => row?.content).length };
}

async function refreshPostFeedback(group) {
  const latest = latestRowsByKey(readJsonLines(groupFile(group, 'posts.jsonl')), 'postId')
    .filter((row) => row.postId && row.state === 'published');
  const removed = [];
  for (const record of latest.slice(0, 20)) {
    try {
      const response = await skoolRequest({ method: 'GET', path: `/posts/${encodeURIComponent(record.postId)}` });
      const post = normalizePost(firstPost(response.json) || response.json);
      appendPrivateJsonLine(groupFile(group, 'posts.jsonl'), {
        ...record,
        state: 'published',
        upvotes: post.upvotes,
        comments: post.comments,
        checkedAt: new Date().toISOString(),
      });
    } catch (error) {
      if (!(error instanceof SkoolError) || error.status !== 404) throw error;
      const row = { ...record, state: 'removed', removedAt: new Date().toISOString(), error: 'not_found' };
      appendPrivateJsonLine(groupFile(group, 'posts.jsonl'), row);
      removed.push(row);
    }
  }
  const sevenDaysAgo = Date.now() - 7 * 24 * 60 * 60_000;
  const removalCount = readJsonLines(groupFile(group, 'posts.jsonl'))
    .filter((row) => row.state === 'removed' && Date.parse(row.removedAt || row.at || '') >= sevenDaysAgo)
    .length;
  if (removalCount >= 2) pauseCampaign(group, 'moderation');
  return { checked: latest.length, removed: removed.map((row) => row.postId), moderationPause: removalCount >= 2 };
}

function purge(args) {
  const group = requiredGroup(args.group);
  const what = requiredEnum(args.what, ['roster', 'enrichment', 'brief', 'all'], 'what');
  const names = what === 'all'
    ? ['members.jsonl', 'state.json', 'harvest-state.json', 'enrichment.jsonl', 'brief.json', 'prospects.json']
    : what === 'roster' ? ['members.jsonl', 'state.json', 'harvest-state.json'] : what === 'enrichment' ? ['enrichment.jsonl'] : ['brief.json'];
  for (const name of names) {
    try { fs.unlinkSync(groupFile(group, name)); } catch (error) { if (error?.code !== 'ENOENT') throw error; }
  }
  return { group, purged: names, ledgerRetained: true };
}

async function discoverGroups(args) {
  const queries = requiredStringArray(args.queries, 1, 12, 'queries');
  const limit = boundedInteger(args.limit, 1, 100, 30);
  const joined = new Set((await sessionStatus()).groups.map((group) => group.slug));
  const cached = readPrivateJson(path.join(workspace, 'discovery.json'));
  if (cached && Array.isArray(cached.items) && Array.isArray(cached.queries) && Date.now() - Date.parse(cached.cachedAt || '') < 7 * 24 * 60 * 60_000
    && queries.every((query) => cached.queries.includes(query))) {
    const items = cached.items.filter((item) => item?.slug && !joined.has(item.slug)
      && (!args.minMembers || item.members >= boundedInteger(args.minMembers, 0, 10_000_000, 0))
      && (!args.maxMembers || item.members <= boundedInteger(args.maxMembers, 1, 10_000_000, 10_000_000)))
      .slice(0, limit);
    return { items, cacheTtlDays: 7, cached: true };
  }
  const seed = joined.values().next().value;
  if (!seed) throw new SkoolError('no_joined_groups', 'Join or sign in to one group before discovery so Cortex can obtain Skool’s current build id.');
  const snapshot = await readGroupSnapshot(seed);
  const found = new Map();
  for (const query of queries) {
    const response = await skoolRequest({ method: 'GET', path: `/_next/data/${encodeURIComponent(snapshot.buildId)}/discovery.json`, query: { q: query, pr: 'free', srt: 'trending' } });
    for (const card of extractDiscoveryGroups(response.json)) {
      if (!card.slug || joined.has(card.slug) || found.has(card.slug)) continue;
      if (args.minMembers && card.members < boundedInteger(args.minMembers, 0, 10_000_000, 0)) continue;
      if (args.maxMembers && card.members > boundedInteger(args.maxMembers, 1, 10_000_000, 10_000_000)) continue;
      found.set(card.slug, card);
      if (found.size >= limit) break;
    }
  }
  const items = [...found.values()];
  writePrivateJson(path.join(workspace, 'discovery.json'), { cachedAt: new Date().toISOString(), queries, items });
  return { items, cacheTtlDays: 7, cached: false };
}

async function qualifyGroups(args) {
  const slugs = requiredStringArray(args.slugs, 1, 50, 'slugs');
  const qualified = [];
  for (const slug of slugs) {
    const snapshot = await readGroupSnapshot(requiredGroup(slug));
    const metadata = snapshot.metadata;
    const minChatLevel = nullableNumber(metadata, ['pluginMinChatLevelEnabled', 'plugin_min_chat_level_enabled']);
    const selfChat = textField(metadata, ['selfChat', 'self_chat']) || null;
    const membershipModel = textField(metadata, ['membershipModel', 'membership_model']) || null;
    const paid = hasPaidMetadata(metadata);
    const verdict = paid ? 'paid' : selfChat && selfChat !== 'on' ? 'blocked' : minChatLevel === null ? 'blocked' : minChatLevel <= 2 ? 'ideal' : minChatLevel <= 4 ? 'viable' : 'expensive';
    qualified.push({ slug, minChatLevel, selfChat, membershipModel, priceMonth: nullableNumber(metadata, ['priceMonth', 'price_month']), totalMembers: nullableNumber(metadata, ['totalMembers', 'total_members']), joinPolicy: textField(metadata, ['joinPolicy', 'join_policy']) || null, verdict, reasons: [paid ? 'paid community' : `chat gate ${minChatLevel ?? 'unknown'}`] });
  }
  writePrivateJson(path.join(workspace, 'prospects.json'), { qualifiedAt: new Date().toISOString(), items: qualified });
  return { items: qualified };
}

function prospectReport(args) {
  const cached = readPrivateJson(path.join(workspace, 'prospects.json'))?.items || [];
  const items = cached.filter((item) => !args.verdict || item.verdict === args.verdict)
    .sort((a, b) => (a.minChatLevel ?? 99) - (b.minChatLevel ?? 99))
    .map((item) => ({ ...item, estimatedPostsToClear: item.minChatLevel === null ? 'unknown' : item.minChatLevel <= 2 ? 'one useful post may be sufficient' : 'unknown without account feedback data' }));
  return { items };
}

async function joinFreeGroup(args) {
  const group = requiredGroup(args.group);
  const snapshot = await readGroupSnapshot(group);
  if (hasPaidMetadata(snapshot.metadata) || checkoutSignal(snapshot.rawText)) {
    throw new SkoolError('paid_or_checkout_detected', 'This community has a paid membership or checkout signal; Cortex will not join it.');
  }
  const answers = Array.isArray(args.answers) ? args.answers.map((answer) => requiredText(answer, 500, 'answer')) : [];
  const request = { method: 'POST', path: `/groups/${group}/join-group`, body: { answers } };
  if (args.dryRun === true) return dryRunResult(group, 'join', request);
  const response = await skoolRequest(request);
  for (let attempt = 0; attempt < 3; attempt += 1) {
    const groups = await sessionStatus();
    if (groups.groups.some((item) => item.slug === group)) {
      appendPrivateJsonLine(groupFile(group, 'joins.jsonl'), { group, state: 'joined', answers, at: new Date().toISOString() });
      return { group, status: 'joined', response: sanitizeSkoolResponse(response.json) };
    }
    if (attempt < 2) await delay(2_000);
  }
  appendPrivateJsonLine(groupFile(group, 'joins.jsonl'), { group, state: 'pending_approval', answers, at: new Date().toISOString() });
  return { group, status: 'pending_approval', response: sanitizeSkoolResponse(response.json) };
}

async function readGroupSnapshot(group) {
  const about = await skoolRequest({ method: 'GET', path: `/${group}/about` });
  const root = about.json || parseNextData(about.text) || {};
  // Read currentGroup by its known location. A generic "first object with
  // metadata and an id" search matches the signed-in *user* object first, which
  // silently stored the viewer's user id as groupId — that made every
  // /posts/:id/comments call fail with `invalid group ID` and dropped
  // commenters from every harvest. Only fall back to a search that explicitly
  // excludes user-shaped objects.
  const currentGroup = pageProp(root, 'currentGroup')
    || findObject(root, (value) => value.metadata
      && (value.id || value.name || value.slug)
      && !value.firstName && !value.first_name && !value.lastName && !value.last_name)
    || {};
  const metadata = asObjectOrEmpty(currentGroup.metadata);
  const buildId = findBuildId(about);
  if (!buildId) throw new SkoolError('build_id_missing', 'Skool did not return a usable page build id.');
  return { group: currentGroup, groupId: textField(currentGroup, ['id', 'groupId']) || groupStateGroupId(group), metadata, buildId, rawText: about.text || '' };
}

function checkoutSignal(text) {
  return typeof text === 'string' && /<iframe[^>]+src=["'][^"']*(?:stripe\.com|checkout|billing|paddle|braintree)/i.test(text);
}

function levelFromSnapshot(snapshot, leaderboard) {
  const minChatLevel = nullableNumber(snapshot.metadata, ['pluginMinChatLevelEnabled', 'plugin_min_chat_level_enabled']);
  const myLevel = findDeepNumber(leaderboard, ['myLevel', 'my_level', 'level', 'currentLevel', 'current_level'])
    ?? nullableNumber(snapshot.metadata, ['level', 'currentLevel', 'current_level']);
  const points = findDeepNumber(leaderboard, ['points', 'point']) ?? nullableNumber(snapshot.metadata, ['points', 'point']);
  const pointsToNext = findDeepNumber(leaderboard, ['pointsToNext', 'points_to_next']) ?? null;
  const chatUnlocked = minChatLevel !== null && myLevel !== null && myLevel >= minChatLevel;
  return { group: snapshot.groupId || null, myLevel, points, pointsToNext, minChatLevel, chatUnlocked, gapToChat: minChatLevel === null || myLevel === null ? null : Math.max(0, minChatLevel - myLevel) };
}

function extractPosts(value) {
  const arrays = findArrays(value, (candidate) => candidate.some((row) => row && typeof row === 'object' && (row.metadata || row.content || row.title)));
  return (arrays[0] || []).map(normalizePost).filter((row) => row.id || row.content || row.title);
}

function firstPost(value) {
  return extractPosts(value)[0] || null;
}

function normalizePost(value) {
  const row = asObjectOrEmpty(value);
  const metadata = asObjectOrEmpty(row.metadata);
  const author = asObjectOrEmpty(row.author || row.user || row.member);
  return {
    id: textField(row, ['id', 'postId', 'post_id']),
    title: truncate(textField(metadata, ['title']) || textField(row, ['title']), 240),
    content: truncate(textField(metadata, ['content']) || textField(row, ['content', 'text']), 12_000),
    labels: arrayStrings(metadata, ['labels']),
    upvotes: numberField(row, ['upvotes', 'upvoteCount', 'upvote_count']) || 0,
    comments: numberField(row, ['comments', 'commentCount', 'comment_count']) || 0,
    author: textField(author, ['name', 'handle', 'firstName']) || null,
    role: textField(author, ['role']) || null,
    at: textField(row, ['createdAt', 'created_at', 'updatedAt', 'updated_at']) || null,
  };
}

function postPatterns(posts) {
  const labels = new Map();
  let questionOpeners = 0;
  let adminPosts = 0;
  for (const post of posts) {
    for (const label of post.labels) labels.set(label, (labels.get(label) || 0) + post.upvotes);
    if (/^\s*(what|how|why|question|has anyone)/i.test(post.title || post.content)) questionOpeners += 1;
    if (/admin|owner|moderator/i.test(String(post.role || ''))) adminPosts += 1;
  }
  return { labelsByEngagement: [...labels.entries()].sort((a, b) => b[1] - a[1]).map(([label, upvotes]) => ({ label, upvotes })), questionOpeners, adminPostShare: posts.length ? adminPosts / posts.length : 0 };
}

function postBody({ groupId, title, content, labels, rootId, parentId }) {
  if (!groupId) throw new SkoolError('group_id_missing', 'Export the group or refresh its brief before publishing.');
  return {
    post_type: rootId ? 'comment' : 'post', group_id: groupId, root_id: rootId || null, parent_id: parentId || null,
    metadata: { title: title || null, content, attachments: [], labels, video_links: [], poll: null, action: null, video_ids: [] },
  };
}

function validateLevelingText(title, content, kind) {
  const combined = `${title || ''}\n${content || ''}`;
  if (/https?:\/\/|\bwww\./i.test(combined)) throw new SkoolError('links_not_allowed', `A leveling ${kind} cannot contain a link.`);
  if (/\b(\$\d|revenue|clients?|earn(?:ed|ing)?\s+\$|i made)\b/i.test(combined)) throw new SkoolError('unsupported_claim', 'Do not publish revenue, client-count, or other unverifiable claims.');
  if (kind !== 'post' && /^(great post|love this|thanks for sharing)[!.\s]*$/i.test(String(content || '').trim())) throw new SkoolError('generic_comment', 'The comment must engage with specific content.');
}

function validateOutreachText(content, bio) {
  if (content.length > 500) throw new SkoolError('message_too_long', 'A first outreach message must be 500 characters or fewer.');
  if (/https?:\/\/|\bwww\./i.test(content)) throw new SkoolError('links_not_allowed', 'A first outreach message cannot contain a link.');
  if (!keyBioTerms(bio).split(' ').some((term) => term && new RegExp(`\\b${escapeRegex(term)}\\b`, 'i').test(content))) throw new SkoolError('missing_personalization', 'A first outreach message must refer to the member’s own bio.');
  if (/\b(revenue|clients?|i made|i earn)\b/i.test(content)) throw new SkoolError('unsupported_claim', 'A first outreach message cannot make sender income or credential claims.');
}

function validateReplySpecificity(content, parentContent) {
  const terms = keyBioTerms(parentContent).split(/\s+/).filter((term) => term.length >= 4);
  if (!terms.some((term) => new RegExp(`\\b${escapeRegex(term)}\\b`, 'i').test(content))) {
    throw new SkoolError('generic_comment', 'A reply must refer to a specific detail from the parent comment.');
  }
}

async function assertOutreachEnabled() {
  let enabled = false;
  try {
    const response = await fetch(`${origin}/api/settings`, { cache: 'no-store' });
    const settings = response.ok ? await response.json() : null;
    enabled = settings?.skoolOutreachEnabled === true;
  } catch {
    // Fail closed while Cortex restarts: a stale spawned process cannot keep
    // sending after the user turned the Store toggle off.
  }
  if (!enabled) {
    throw new SkoolError('outreach_disabled', 'Skool outreach is disabled in the App Store card. Enable it there before sending messages.');
  }
}

function assertOutreachHealth(group) {
  const rows = outreachRows(group);
  const latest = latestRowsByKey(rows, 'userId');
  const sentOrReplied = latest.filter((row) => row.state === 'sent' || row.state === 'replied');
  const replies = latest.filter((row) => row.state === 'replied').length;
  const terminal = rows.filter((row) => ['sent', 'replied', 'failed', 'skipped', 'blocked'].includes(row.state));
  let consecutiveFailures = 0;
  for (let index = terminal.length - 1; index >= 0 && terminal[index].state === 'failed'; index -= 1) consecutiveFailures += 1;
  if (consecutiveFailures >= OUTREACH_FAILURE_LIMIT) {
    pauseCampaign(group, 'consecutive_send_failures');
    throw new SkoolError('outreach_circuit_open', 'Outreach is paused after three failed chat requests. Review the failures before resuming.');
  }
  if (sentOrReplied.length >= OUTREACH_REPLY_SAMPLE && replies / sentOrReplied.length < OUTREACH_REPLY_FLOOR) {
    pauseCampaign(group, 'reply_rate');
    throw new SkoolError('outreach_circuit_open', 'Outreach is paused because the reply rate is below 5% across the latest 40 sends.');
  }
}

function outreachRows(group) {
  return readJsonLines(groupFile(group, 'outreach.jsonl'));
}

// Read-only progress view over the harvest checkpoint. The harvest writes state
// after every task, so this reports live progress for a batch still in flight —
// which is the only way to see how far a long, time-bounded run has actually got.
function harvestStatus(args) {
  const group = requiredGroup(args.group);
  const stateFile = groupFile(group, 'harvest-state.json');
  const membersCollected = readRows(groupFile(group, 'members.jsonl')).length;
  let state = null;
  try { state = JSON.parse(fs.readFileSync(stateFile, 'utf8')); } catch { state = null; }
  if (!state || typeof state !== 'object') {
    return { group, started: false, membersCollected, message: 'No harvest checkpoint yet for this group.' };
  }
  const totalPages = Number.isInteger(state.totalPages) ? state.totalPages : null;
  const lastCompletedPage = Number.isInteger(state.lastCompletedPage) ? state.lastCompletedPage : 0;
  const current = state.current && typeof state.current === 'object' ? state.current : null;
  const tasks = Array.isArray(current?.tasks) ? current.tasks.length : 0;
  const taskIndex = Number.isInteger(current?.taskIndex) ? current.taskIndex : 0;
  const updatedAt = typeof state.updatedAt === 'string' ? state.updatedAt : null;
  const idleSeconds = updatedAt ? Math.max(0, Math.round((Date.now() - Date.parse(updatedAt)) / 1000)) : null;
  return {
    group,
    started: true,
    completed: state.completed === true,
    pagesCompleted: lastCompletedPage,
    totalPages,
    percentComplete: totalPages ? Math.round((lastCompletedPage / totalPages) * 1000) / 10 : null,
    nextPage: Number.isInteger(state.nextPage) ? state.nextPage : null,
    pageInFlight: current ? { page: current.page, postsOnPage: current.posts, tasksDone: taskIndex, tasksOnPage: tasks } : null,
    membersCollected,
    updatedAt,
    idleSeconds,
    // A checkpoint that has not moved for a while means no batch is running,
    // not that one is stuck: harvest_members only writes while it is working.
    likelyRunning: idleSeconds !== null && idleSeconds < 120,
  };
}

function groupFile(group, name) {
  const file = path.join(groupDirectory(group), name);
  if (path.dirname(file) !== groupDirectory(group)) throw new SkoolError('invalid_path', 'Invalid Skool group file.');
  return file;
}

function readJsonLines(file) {
  let source;
  try { source = fs.readFileSync(file, 'utf8'); } catch (error) { if (error?.code === 'ENOENT') return []; throw error; }
  const rows = [];
  for (const line of source.split('\n')) {
    if (!line) continue;
    try { rows.push(JSON.parse(line)); } catch { /* ignore partial trailing JSONL record */ }
  }
  return rows;
}

function appendPrivateJsonLine(file, value) {
  ensurePrivateDirectory(path.dirname(file));
  fs.appendFileSync(file, `${JSON.stringify(value)}\n`, { encoding: 'utf8', mode: 0o600 });
  try { fs.chmodSync(file, 0o600); } catch { /* best effort */ }
}

function readPrivateJson(file) {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch (error) { if (error?.code === 'ENOENT' || error instanceof SyntaxError) return null; throw error; }
}

function latestRowsByKey(rows, key) {
  const map = new Map();
  for (const row of rows) if (row && typeof row[key] === 'string') map.set(row[key], row);
  return [...map.values()];
}

function groupDirectories() {
  try {
    return fs.readdirSync(workspace, { withFileTypes: true }).filter((entry) => entry.isDirectory() && GROUP_RE.test(entry.name)).map((entry) => entry.name);
  } catch (error) { if (error?.code === 'ENOENT') return []; throw error; }
}

function usageFile(group) { return groupFile(group, 'usage.json'); }

function usageSummary(group) {
  const today = dateKey();
  const usage = readPrivateJson(usageFile(group)) || {};
  const current = usage[today] || {};
  return { posts: current.post || 0, comments: current.comment || 0, replies: current.reply || 0, sends: current.send || 0, browserSearches: current.browser_search || 0 };
}

function dailyUsageCount(kind, requestedGroup = null) {
  return (requestedGroup ? [requestedGroup] : groupDirectories()).reduce((total, group) => total + Number(usageSummary(group)[usageName(kind)] || 0), 0);
}

function usageName(kind) {
  return kind === 'browser_search' ? 'browserSearches' : `${kind}s`;
}

function assertUsageAvailable(group, kind, { soft = false } = {}) {
  const summary = usageSummary(group);
  const groupLimit = { post: 1, comment: 5, reply: 20, send: 15, browser_search: 40 }[kind] ?? 0;
  const globalLimit = { post: 3, comment: 10, reply: 20, send: 20, browser_search: 40 }[kind] ?? 0;
  const used = summary[usageName(kind)] || 0;
  const globallyUsed = dailyUsageCount(kind);
  const available = used < groupLimit && globallyUsed < globalLimit;
  if (!available && !soft) throw new SkoolError('cap_exhausted', `Daily ${kind} cap is exhausted.`);
  return available;
}

function assertActionAvailable(group, kind, { soft = false } = {}) {
  if (!assertUsageAvailable(group, kind, { soft })) return false;
  const gap = ACTION_GAPS_MS[kind] || 0;
  if (!gap) return true;
  const lastAt = lastActionAt(group, kind);
  const available = !lastAt || Date.now() - lastAt >= gap;
  if (!available && !soft) {
    const seconds = Math.ceil((gap - (Date.now() - lastAt)) / 1_000);
    throw new SkoolError('cap_exhausted', `${kind} pacing requires waiting ${seconds}s before another action.`);
  }
  return available;
}

function lastActionAt(group, kind) {
  const groups = kind === 'post' || kind === 'comment' ? [group] : groupDirectories();
  const files = kind === 'post'
    ? groups.flatMap((slug) => readJsonLines(groupFile(slug, 'posts.jsonl')))
    : kind === 'comment'
      ? groups.flatMap((slug) => readJsonLines(groupFile(slug, 'comments.jsonl')))
      : kind === 'reply'
        ? groups.flatMap((slug) => readJsonLines(groupFile(slug, 'replies.jsonl')))
        : groups.flatMap((slug) => readJsonLines(groupFile(slug, 'outreach.jsonl')).filter((row) => row.state === 'sent'));
  const timestamps = files
    .map((row) => Date.parse(row.at || ''))
    .filter(Number.isFinite);
  return timestamps.length ? Math.max(...timestamps) : null;
}

function recordUsage(group, kind) {
  const file = usageFile(group);
  const all = readPrivateJson(file) || {};
  const today = dateKey();
  const current = all[today] || {};
  current[kind] = Number(current[kind] || 0) + 1;
  current.updatedAt = new Date().toISOString();
  all[today] = current;
  writePrivateJson(file, all);
}

function dryRunResult(group, kind, request) {
  appendPrivateJsonLine(groupFile(group, 'dry-run.jsonl'), { kind, request, dryRun: true, at: new Date().toISOString() });
  return { group, dryRun: true, request };
}

function dateKey(date = new Date()) { return date.toISOString().slice(0, 10); }

function isQuietHour(timeZone) {
  if (!timeZone) return false;
  try {
    const hour = Number(new Intl.DateTimeFormat('en-US', { timeZone, hour: '2-digit', hourCycle: 'h23' }).format(new Date()));
    return hour >= 21 || hour < 8;
  } catch { return false; }
}

function campaignFile(group) { return groupFile(group, 'campaign.json'); }

function newCampaign(group) {
  return { group, goal: 'unlock_chat_then_outreach', state: 'assessing', history: [], pausedReason: null, outreachPaused: false, nextWakeAt: null };
}

function readCampaign(group) { return readPrivateJson(campaignFile(group)); }

function updateCampaign(group, mutate) {
  const next = mutate(readCampaign(group) || newCampaign(group));
  writePrivateJson(campaignFile(group), next);
  return next;
}

function transitionCampaign(group, campaign, nextState, why) {
  const level = readPrivateJson(groupFile(group, 'brief.json')) || {};
  const next = {
    ...campaign,
    state: nextState,
    minChatLevel: level.minChatLevel ?? campaign.minChatLevel ?? null,
    level: level.myLevel ?? campaign.level ?? null,
    points: level.points ?? campaign.points ?? null,
    gapToChat: level.minChatLevel === null || level.myLevel === null || level.minChatLevel === undefined || level.myLevel === undefined ? campaign.gapToChat ?? null : Math.max(0, level.minChatLevel - level.myLevel),
    nextWakeAt: new Date(Date.now() + 6 * 60 * 60_000).toISOString(),
    history: [...(campaign.history || []), { at: new Date().toISOString(), from: campaign.state, to: nextState, why }].slice(-500),
  };
  writePrivateJson(campaignFile(group), next);
  return next;
}

function pauseCampaign(group, reason) {
  return updateCampaign(group, (campaign) => ({ ...campaign, state: 'paused', pausedReason: reason, outreachPaused: true, history: [...(campaign.history || []), { at: new Date().toISOString(), from: campaign.state, to: 'paused', why: reason }].slice(-500) }));
}

function markConversationReply(groupId, userId) {
  for (const group of groupDirectories()) {
    const rows = latestRowsByKey(readJsonLines(groupFile(group, 'outreach.jsonl')), 'userId');
    const row = rows.find((candidate) => candidate.userId === userId && candidate.groupId === groupId && candidate.state === 'sent');
    if (row) appendPrivateJsonLine(groupFile(group, 'outreach.jsonl'), { ...row, state: 'replied', at: new Date().toISOString() });
  }
}

function groupStateGroupId(group) {
  const state = readState(groupFile(group, 'state.json'), group);
  return state?.groupId || null;
}

function confirmedIdentityLabel(group, userId) {
  const row = latestRowsByKey(readJsonLines(groupFile(group, 'enrichment.jsonl')), 'userId').find((candidate) => candidate.userId === userId && candidate.state === 'matched');
  return row ? `${row.platform}:${row.url}` : null;
}

function safeTarget(row) {
  return { userId: row.userId, groupId: row.groupId, handle: row.handle, name: row.name, bio: row.bio, location: row.location || null, role: row.role || null, timeZone: row.timeZone || null };
}

function firstName(name) { return String(name || '').trim().split(/\s+/)[0] || 'there'; }

function extractId(value) {
  const root = asObjectOrEmpty(value);
  return textField(root, ['id', 'channelId', 'channel_id', 'postId', 'post_id']) || findDeepText(value, ['id', 'channelId', 'channel_id', 'postId', 'post_id']);
}

function hasPriorMessages(value) {
  const root = asObjectOrEmpty(value);
  return Boolean(root.hasMessages || root.has_messages || (Array.isArray(root.messages) && root.messages.length));
}

function extractUsers(value) {
  const arrays = findArrays(value, (candidate) => candidate.every((row) => row && typeof row === 'object'));
  return arrays[0] || [];
}

function extractDiscoveryGroups(value) {
  const arrays = findArrays(value, (candidate) => candidate.some((row) => asObjectOrEmpty(row).group));
  return (arrays[0] || []).map((card) => {
    const group = asObjectOrEmpty(asObjectOrEmpty(card).group);
    const metadata = asObjectOrEmpty(group.metadata);
    return { slug: textField(group, ['name', 'slug']), displayName: textField(metadata, ['displayName', 'display_name']) || textField(group, ['name']), members: numberField(metadata, ['totalMembers', 'total_members']) || 0, description: truncate(textField(metadata, ['description']), 1_000), membershipModel: textField(metadata, ['membershipModel', 'membership_model']) || null };
  }).filter((group) => group.slug);
}

function hasPaidMetadata(metadata) {
  if (['priceMonth', 'priceYear', 'price', 'price_month', 'price_year'].some((key) => metadata[key] !== undefined && metadata[key] !== null && metadata[key] !== '')) return true;
  const model = textField(metadata, ['membershipModel', 'membership_model']).toLowerCase();
  return Boolean(model) && !['free', 'freemium', 'open'].includes(model);
}

function arrayStrings(value, keys) {
  const object = asObjectOrEmpty(value);
  for (const key of keys) if (Array.isArray(object[key])) return object[key].filter((item) => typeof item === 'string' && item.trim()).map((item) => item.trim().slice(0, 120));
  return [];
}

function arrayField(value, keys) {
  const object = asObjectOrEmpty(value);
  for (const key of keys) if (Array.isArray(object[key])) return object[key];
  return [];
}

function nullableNumber(value, keys) {
  const number = numberField(value, keys);
  return Number.isFinite(number) ? number : null;
}

function findObject(value, predicate, depth = 0) {
  if (!value || typeof value !== 'object' || depth > 8) return null;
  if (!Array.isArray(value) && predicate(value)) return value;
  for (const child of Object.values(value)) {
    const found = findObject(child, predicate, depth + 1);
    if (found) return found;
  }
  return null;
}

function findArrays(value, predicate, depth = 0, found = []) {
  if (!value || typeof value !== 'object' || depth > 8) return found;
  if (Array.isArray(value)) {
    if (predicate(value)) found.push(value);
    for (const child of value) findArrays(child, predicate, depth + 1, found);
    return found;
  }
  for (const child of Object.values(value)) findArrays(child, predicate, depth + 1, found);
  return found;
}

function findDeepNumber(value, keys, depth = 0) {
  if (!value || typeof value !== 'object' || depth > 8) return null;
  const direct = nullableNumber(value, keys);
  if (direct !== null) return direct;
  for (const child of Object.values(value)) {
    const found = findDeepNumber(child, keys, depth + 1);
    if (found !== null) return found;
  }
  return null;
}

function findDeepText(value, keys, depth = 0) {
  if (!value || typeof value !== 'object' || depth > 8) return '';
  const direct = textField(value, keys);
  if (direct) return direct;
  for (const child of Object.values(value)) {
    const found = findDeepText(child, keys, depth + 1);
    if (found) return found;
  }
  return '';
}

// Reads a named key out of Next.js `props.pageProps`, tolerating both a parsed
// __NEXT_DATA__ document and an already-unwrapped pageProps object.
function pageProp(root, key) {
  const direct = asObjectOrEmpty(asObjectOrEmpty(asObjectOrEmpty(root).props).pageProps)[key];
  if (direct && typeof direct === 'object') return direct;
  const unwrapped = asObjectOrEmpty(asObjectOrEmpty(root).pageProps)[key];
  if (unwrapped && typeof unwrapped === 'object') return unwrapped;
  const flat = asObjectOrEmpty(root)[key];
  return flat && typeof flat === 'object' ? flat : null;
}

function parseNextData(text) {
  if (typeof text !== 'string') return null;
  const json = text.match(/<script[^>]+id="__NEXT_DATA__"[^>]*>([\s\S]*?)<\/script>/i)?.[1];
  try { return json ? JSON.parse(json) : null; } catch { return null; }
}

function requiredText(value, max, name) {
  if (typeof value !== 'string' || !value.trim() || value.length > max) throw new SkoolError('invalid_arguments', `${name} must be a non-empty string up to ${max} characters.`);
  return value.trim();
}

function requiredEnum(value, options, name) {
  if (typeof value !== 'string' || !options.includes(value)) throw new SkoolError('invalid_arguments', `${name} is invalid.`);
  return value;
}

function requiredStringArray(value, min, max, name) {
  if (!Array.isArray(value) || value.length < min || value.length > max || value.some((item) => typeof item !== 'string' || !item.trim() || item.length > 500)) throw new SkoolError('invalid_arguments', `${name} must contain ${min} to ${max} strings.`);
  return value.map((item) => item.trim());
}

function escapeRegex(value) { return String(value).replace(/[.*+?^${}()|[\]\\]/g, '\\$&'); }

function sanitizeSkoolResponse(value) {
  if (!value || typeof value !== 'object') return null;
  return { id: extractId(value) || null, status: textField(value, ['status']) || null };
}

async function fetchBuildId(group) {
  const about = await skoolRequest({ method: 'GET', path: `/${group}/about` });
  const buildId = findBuildId(about);
  if (!buildId) throw new SkoolError('build_id_missing', 'Skool did not return a usable page build id. Try the export again.');
  return buildId;
}

async function fetchMemberPage(group, page, buildId, filter = null) {
  const response = await skoolRequest({
    method: 'GET',
    path: `/_next/data/${encodeURIComponent(buildId)}/${group}/-/members.json`,
    query: { group, p: String(page), ...(filter ? { t: filter } : {}) },
  });
  const envelope = findMemberEnvelope(response.json);
  if (!envelope) throw new SkoolError('roster_shape_changed', 'Skool returned an unexpected member-list response. No page was saved.');
  return envelope;
}

// Skool blocks unpaced bursts at the connection level: 30 requests fired back
// to back (~3.7/s) were cut off for ~2 minutes, while 1.3s spacing sustained
// indefinitely. Pace every Skool call from one shared clock so a long harvest
// never provokes the block in the first place — recovering from it costs far
// more than the delay does.
// Pace per endpoint class, matching the transport's per-endpoint buckets. A
// single shared clock serialized everything at the engagement endpoints' rate,
// which silently defeated both the profile bucket (240/min) and concurrent
// hydration: four "parallel" profile reads were spaced 1.5s apart and the whole
// map import ran at a measured 40/min.
const SKOOL_REQUEST_GAP_MS = { profile: 250, default: 1_500 };
const skoolNextRequestAt = { profile: 0, default: 0 };

function skoolPaceClass(payload) {
  return /^\/users\/[A-Za-z0-9_%-]+$/.test(String(payload?.path || '')) ? 'profile' : 'default';
}

async function paceSkoolRequest(payload) {
  const key = skoolPaceClass(payload);
  const gap = SKOOL_REQUEST_GAP_MS[key];
  const now = Date.now();
  const waitMs = skoolNextRequestAt[key] - now;
  skoolNextRequestAt[key] = Math.max(now, skoolNextRequestAt[key]) + gap;
  if (waitMs > 0) await delay(waitMs);
}

async function skoolRequest(payload) {
  for (let attempt = 0; ; attempt += 1) {
    await paceSkoolRequest(payload);
    try {
      return await skoolRequestOnce(payload);
    } catch (error) {
      // Retrying a write could create a duplicate post or chat request after an
      // ambiguous network failure. Only idempotent GETs receive bounded retry.
      const retryable = payload?.method === 'GET'
        && error instanceof SkoolError
        && (error.code === 'skool_rate_limited'
          || error.status === 429
          || (error.status !== undefined && error.status >= 500));
      if (!retryable || attempt >= 4) throw error;
      // A Skool block clears in roughly two minutes, so back off on that scale
      // rather than the 1-30s ladder used for ordinary 5xx blips.
      const blocked = error.code === 'skool_rate_limited' || error.status === 429;
      await delay(blocked
        ? Math.min(30_000 * (2 ** attempt), 150_000)
        : Math.min(1_000 * (2 ** attempt), 30_000));
    }
  }
}

async function skoolRequestOnce(payload) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);
  try {
    const response = await fetch(`${origin}/api/internal-browser`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-cortex-browser-capability': browserCapability,
        'x-cortex-product-mcp': 'skool',
      },
      body: JSON.stringify({ action: 'skool-request', payload }),
      cache: 'no-store',
      signal: controller.signal,
    });
    const body = await response.json().catch(() => null);
    // The Next bridge mirrors Electron's typed Skool sign-out payload as an
    // outer 401/403 response. Recognize that exact code before treating the
    // transport status as a generic bridge failure, so session_status can open
    // the fixed user login page. Do not treat a bare 403 as a sign-out: it can
    // also mean a rejected capability or server-only action.
    if (body && typeof body === 'object' && body.code === 'skool_signed_out') {
      throw new SkoolError(
        'skool_signed_out',
        'Skool is signed out in Cortex Internal Browser. Sign in there and try again.',
        Number.isInteger(body.status) ? body.status : response.status,
      );
    }
    if (!response.ok) {
      throw new SkoolError('browser_bridge_failed', body?.error || `Cortex browser bridge returned HTTP ${response.status}.`, response.status);
    }
    if (!body || typeof body !== 'object') throw new SkoolError('browser_bridge_failed', 'Cortex browser bridge returned an invalid response.');
    if (body.code === 'skool_rate_limited') {
      throw new SkoolError('skool_rate_limited', body.error || 'Skool is rate-limiting this session. Wait about two minutes and resume the harvest.', Number.isInteger(body.status) ? body.status : 429);
    }
    if (body.code === 'skool_signed_out' || body.status === 401) {
      throw new SkoolError('skool_signed_out', 'Skool is signed out in Cortex Internal Browser. Sign in there and try again.', body.status);
    }
    if (typeof body.error === 'string') throw new SkoolError(body.code || 'skool_request_failed', body.error, Number.isInteger(body.status) ? body.status : undefined);
    return body;
  } catch (error) {
    if (error instanceof SkoolError) throw error;
    if (error?.name === 'AbortError') throw new SkoolError('browser_bridge_timeout', 'Cortex browser bridge timed out.');
    throw new SkoolError('browser_bridge_failed', 'Cortex browser bridge could not be reached. Use the desktop app and try again.');
  } finally {
    clearTimeout(timer);
  }
}

function findBuildId(response) {
  const source = typeof response.text === 'string'
    ? response.text
    : JSON.stringify(response.json || '');
  return source.match(/"buildId"\s*:\s*"([A-Za-z0-9_-]{4,128})"/)?.[1] || null;
}

function findMemberEnvelope(value, depth = 0) {
  if (!value || typeof value !== 'object' || depth > 5) return null;
  const obj = value;
  // Skool's live Next-data member payload is `pageProps.users`; keep the
  // fallback keys for older fixtures/rollouts, but prefer the production shape.
  const items = [obj.users, obj.items, obj.members, obj.data, obj.results].find(Array.isArray);
  const total = numberField(obj, ['total', 'totalMembers']);
  const totalPages = numberField(obj, ['totalPages', 'pages']);
  if (Array.isArray(items) && Number.isFinite(total) && Number.isFinite(totalPages)) {
    return {
      items,
      total: Math.max(0, total),
      totalPages: Math.max(1, totalPages),
      groupId: textField(obj, ['groupId']) || null,
    };
  }
  for (const child of Object.values(obj)) {
    if (!child || typeof child !== 'object' || Array.isArray(child)) continue;
    const found = findMemberEnvelope(child, depth + 1);
    if (found) return found;
  }
  return null;
}

function normalizeMember(value, { includeEmail = false, source = null, completeness = 'full', groupId: fallbackGroupId = null } = {}) {
  const user = asObjectOrEmpty(value);
  const member = asObjectOrEmpty(user.member);
  const metadata = asObjectOrEmpty(user.metadata);
  const userId = textField(user, ['id', 'userId', 'user_id']) || textField(member, ['userId', 'user_id']);
  const groupId = textField(member, ['groupId', 'group_id']) || fallbackGroupId;
  const name = [textField(user, ['firstName', 'first_name']), textField(user, ['lastName', 'last_name'])].filter(Boolean).join(' ') || textField(user, ['displayName', 'display_name', 'name', 'handle']);
  if (!userId || !name) return null;
  const bio = truncate(textField(metadata, ['bio']), MAX_BIO_CHARS);
  const bioUrls = extractHttpUrls(bio);
  const findBioChannel = (channel) => bioUrls.find((url) => socialUrl(url, channel));
  return {
    userId,
    groupId: groupId || null,
    name: truncate(name, 240),
    handle: truncate(textField(user, ['name', 'handle', 'username']), 160) || null,
    bio,
    location: truncate(textField(metadata, ['location']), 240) || null,
    linkedin: socialUrl(textField(metadata, ['linkLinkedin', 'link_linkedin']), 'linkedin') || findBioChannel('linkedin') || null,
    facebook: socialUrl(textField(metadata, ['linkFacebook', 'link_facebook']), 'facebook') || findBioChannel('facebook') || null,
    instagram: socialUrl(textField(metadata, ['linkInstagram', 'link_instagram']), 'instagram') || findBioChannel('instagram') || null,
    twitter: socialUrl(textField(metadata, ['linkTwitter', 'link_twitter']), 'twitter') || findBioChannel('twitter') || null,
    youtube: socialUrl(textField(metadata, ['linkYoutube', 'link_youtube']), 'youtube') || findBioChannel('youtube') || null,
    website: httpUrl(textField(metadata, ['linkWebsite', 'link_website'])) || bioUrls.find((url) => !MEMBER_CHANNELS.slice(0, 5).some((channel) => socialUrl(url, channel))) || null,
    bioUrls,
    sources: source ? [source] : [],
    profileCompleteness: completeness === 'thin' ? 'thin' : 'full',
    role: truncate(textField(member, ['role']), 64) || null,
    timeZone: truncate(textField(user, ['timeZone', 'timezone', 'time_zone']), 80) || null,
    online: metadata.online === true,
    lastOffline: textField(metadata, ['lastOffline', 'last_offline']) || textField(member, ['lastOffline', 'last_offline']) || null,
    joinedAt: textField(member, ['approvedAt', 'approved_at', 'createdAt', 'created_at']) || null,
    ...(includeEmail && textField(user, ['email']) ? { email: truncate(textField(user, ['email']), 320) } : {}),
  };
}

function normalizeGroup(value) {
  const group = asObjectOrEmpty(value);
  const metadata = asObjectOrEmpty(group.metadata);
  const membership = asObjectOrEmpty(metadata.member);
  const slug = textField(group, ['slug', 'name', 'handle']);
  if (!slug) return null;
  return {
    slug,
    display: textField(metadata, ['displayName', 'display_name', 'title']) || textField(group, ['displayName', 'title', 'name']) || slug,
    members: numberField(metadata, ['totalMembers', 'total_members']) || numberField(group, ['members', 'memberCount', 'totalMembers']) || 0,
    role: textField(membership, ['role']) || textField(group, ['role']) || null,
  };
}

function arrayFromResponse(value, keys) {
  const root = asObjectOrEmpty(value);
  for (const key of keys) if (Array.isArray(root[key])) return root[key];
  for (const nested of Object.values(root)) {
    if (!nested || typeof nested !== 'object' || Array.isArray(nested)) continue;
    const found = arrayFromResponse(nested, keys);
    if (found.length) return found;
  }
  return [];
}

function readRows(file) {
  let source;
  try { source = fs.readFileSync(file, 'utf8'); } catch (error) { if (error?.code === 'ENOENT') return []; throw error; }
  const rows = new Map();
  for (const line of source.split('\n')) {
    if (!line) continue;
    try {
      const row = JSON.parse(line);
      if (row && typeof row.userId === 'string') rows.set(row.userId, row);
    } catch { /* A partial trailing JSONL record cannot become a member. */ }
  }
  return [...rows.values()];
}

function uniqueMemberRows(rows) {
  const unique = new Map();
  for (const row of rows) unique.set(row.userId, row);
  return [...unique.values()];
}

function upsertMemberRows(file, rowsById, candidates) {
  const changed = [];
  let upgraded = false;
  for (const candidate of candidates) {
    if (!candidate?.userId) continue;
    const previous = rowsById.get(candidate.userId) || null;
    const merged = mergeMemberRow(previous, candidate);
    if (!previous || JSON.stringify(previous) !== JSON.stringify(merged)) changed.push(merged);
    if (previous?.profileCompleteness === 'thin' && merged.profileCompleteness === 'full') upgraded = true;
    rowsById.set(candidate.userId, merged);
  }
  appendRows(file, changed);
  return { changed: changed.length > 0, upgraded };
}

function mergeMemberRow(previous, incoming) {
  if (!previous) return { ...incoming, sources: memberSources(incoming) };
  const merged = { ...previous };
  for (const key of ['groupId', 'name', 'handle', 'bio', 'location', 'linkedin', 'facebook', 'instagram', 'twitter', 'youtube', 'website', 'role', 'timeZone', 'lastOffline', 'joinedAt', 'email']) {
    const value = incoming[key];
    if (value !== null && value !== undefined && value !== '') merged[key] = value;
  }
  if (incoming.online === true) merged.online = true;
  merged.bioUrls = [...new Set([...(Array.isArray(previous.bioUrls) ? previous.bioUrls : []), ...(Array.isArray(incoming.bioUrls) ? incoming.bioUrls : [])])];
  merged.sources = [...new Set([...memberSources(previous), ...memberSources(incoming)])];
  merged.profileCompleteness = previous.profileCompleteness === 'full' || incoming.profileCompleteness === 'full' || !previous.profileCompleteness
    ? 'full'
    : 'thin';
  return merged;
}

function memberSources(row) {
  return [...new Set(Array.isArray(row?.sources) ? row.sources.filter((source) => MEMBER_SOURCES.includes(source)) : [])];
}

function memberLinkCount(row) {
  return MEMBER_CHANNELS.filter((channel) => Boolean(row?.[channel])).length;
}

/**
 * A normal numbered roster page is a disjoint slice. A rapidly changing sort
 * can shift a boundary by a few entries, but it cannot legitimately turn an
 * entire 30-member page into a near-copy of an earlier page. Do not advance the
 * checkpoint or write such a page: callers must never mistake requests made
 * for verified roster progress.
 */
function assertMemberPageProgress({ requestedPage, pageRows, newRows }) {
  if (!pageRows.length) {
    throw new SkoolError(
      'roster_page_empty',
      `Skool returned no usable member rows for page ${requestedPage}. The export stopped without advancing its checkpoint.`,
    );
  }
  if (requestedPage === 1) return;
  const requiredNewRows = Math.ceil(pageRows.length * MINIMUM_NEW_PAGE_RATIO);
  if (newRows.length >= requiredNewRows) return;
  const overlapPercent = Math.round((1 - (newRows.length / pageRows.length)) * 100);
  throw new SkoolError(
    'roster_pagination_stalled',
    `Skool returned an overlapping member page ${requestedPage} (${overlapPercent}% already seen). The export stopped before saving it; the checkpoint remains on the last validated page. This is not a complete roster.`,
  );
}

function memberPageFingerprint(rows) {
  return createHash('sha256').update(rows.map((row) => row.userId).sort().join('\n')).digest('hex');
}

function appendRows(file, rows) {
  if (!rows.length) return;
  fs.appendFileSync(file, `${rows.map((row) => JSON.stringify(row)).join('\n')}\n`, { encoding: 'utf8', mode: 0o600 });
  try { fs.chmodSync(file, 0o600); } catch { /* best effort on non-POSIX filesystems */ }
}

function readState(file, group) {
  try {
    const state = JSON.parse(fs.readFileSync(file, 'utf8'));
    if (!state || state.group !== group || !Number.isInteger(state.lastPage)) return null;
    return state;
  } catch {
    return null;
  }
}

function writePrivateJson(file, value) {
  const temporary = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(temporary, `${JSON.stringify(value, null, 2)}\n`, { encoding: 'utf8', mode: 0o600 });
  try { fs.chmodSync(temporary, 0o600); } catch { /* best effort on non-POSIX filesystems */ }
  fs.renameSync(temporary, file);
}

function ensurePrivateDirectory(directory) {
  fs.mkdirSync(directory, { recursive: true, mode: 0o700 });
  try { fs.chmodSync(directory, 0o700); } catch { /* best effort on non-POSIX filesystems */ }
}

function groupDirectory(group) {
  const directory = path.join(workspace, group);
  if (path.dirname(directory) !== workspace) throw new SkoolError('invalid_group', 'Invalid Skool group slug.');
  return directory;
}

function requiredGroup(value) {
  if (typeof value !== 'string' || !GROUP_RE.test(value)) {
    throw new SkoolError('invalid_group', 'group must be a lowercase Skool group slug.');
  }
  return value;
}

function boundedInteger(value, min, max, fallback) {
  if (value === undefined) return fallback;
  if (!Number.isInteger(value) || value < min || value > max) {
    throw new SkoolError('invalid_arguments', `Expected an integer from ${min} to ${max}.`);
  }
  return value;
}

function optionalTimestamp(value) {
  if (value === undefined) return 0;
  if (typeof value !== 'string') throw new SkoolError('invalid_arguments', 'joinedAfter must be an ISO-8601 timestamp.');
  const timestamp = Date.parse(value);
  if (!Number.isFinite(timestamp)) throw new SkoolError('invalid_arguments', 'joinedAfter must be an ISO-8601 timestamp.');
  return timestamp;
}

function optionalText(value, max) {
  if (value === undefined) return '';
  if (typeof value !== 'string' || !value.trim() || value.length > max) throw new SkoolError('invalid_arguments', 'Invalid text filter.');
  return value.trim();
}

function socialUrl(raw, platform) {
  const value = httpUrl(raw);
  if (!value) return null;
  try {
    const url = new URL(value);
    const host = url.hostname.toLocaleLowerCase();
    const allowed = platform === 'linkedin'
      ? host === 'linkedin.com' || host.endsWith('.linkedin.com')
      : platform === 'facebook'
        ? host === 'facebook.com' || host.endsWith('.facebook.com') || host === 'fb.com' || host.endsWith('.fb.com')
        : platform === 'instagram'
          ? host === 'instagram.com' || host.endsWith('.instagram.com')
          : platform === 'twitter'
            ? host === 'twitter.com' || host.endsWith('.twitter.com') || host === 'x.com' || host.endsWith('.x.com')
            : platform === 'youtube'
              ? host === 'youtube.com' || host.endsWith('.youtube.com') || host === 'youtu.be' || host.endsWith('.youtu.be')
              : false;
    if (!allowed) return null;
    url.search = '';
    url.hash = '';
    return url.toString();
  } catch {
    return null;
  }
}

function httpUrl(raw) {
  if (typeof raw !== 'string' || !raw.trim() || raw.length > 2_048) return null;
  try {
    const url = new URL(raw.trim());
    return url.protocol === 'https:' || url.protocol === 'http:' ? url.toString() : null;
  } catch {
    return null;
  }
}

function extractHttpUrls(value) {
  const found = String(value || '').match(/https?:\/\/[^\s<>"']+/gi) || [];
  return [...new Set(found.map((url) => httpUrl(url.replace(/[),.;!?]+$/, ''))).filter(Boolean))];
}

function keyBioTerms(bio) {
  const ignored = new Set(['about', 'after', 'also', 'and', 'are', 'been', 'been', 'from', 'have', 'into', 'just', 'like', 'more', 'that', 'the', 'their', 'this', 'with', 'your']);
  return String(bio || '').toLocaleLowerCase().match(/[a-z][a-z0-9-]{2,}/g)?.filter((term) => !ignored.has(term)).slice(0, 2).join(' ') || '';
}

function asObjectOrEmpty(value) {
  return value && typeof value === 'object' && !Array.isArray(value) ? value : {};
}

function textField(value, keys) {
  const object = asObjectOrEmpty(value);
  for (const key of keys) {
    const candidate = object[key];
    if (typeof candidate === 'string' && candidate.trim()) return candidate.trim();
  }
  return '';
}

function numberField(value, keys) {
  const object = asObjectOrEmpty(value);
  for (const key of keys) {
    const candidate = Number(object[key]);
    if (Number.isFinite(candidate)) return candidate;
  }
  return NaN;
}

function truncate(value, max) {
  return String(value || '').replace(/\s+/g, ' ').trim().slice(0, max);
}

function normalizeOrigin(value) {
  try {
    const url = new URL(value);
    const host = url.hostname.toLocaleLowerCase();
    if (url.protocol !== 'http:' || url.username || url.password || !['127.0.0.1', 'localhost', '::1', '[::1]'].includes(host)) return '';
    return url.origin;
  } catch {
    return '';
  }
}

function normalizeWorkspace(value) {
  if (!value || !path.isAbsolute(value)) return '';
  return path.resolve(value);
}

function textResult(value, isError = false) {
  return { content: [{ type: 'text', text: JSON.stringify(value) }], ...(isError ? { isError: true } : {}) };
}

function errorPayload(error) {
  if (error instanceof SkoolError) return { error: error.message, code: error.code };
  return { error: 'Skool could not complete this request.', code: 'skool_internal_error' };
}

class SkoolError extends Error {
  constructor(code, message, status) {
    super(message);
    this.code = code;
    this.status = status;
  }
}

function delay(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

const transport = new StdioServerTransport();
await server.connect(transport);
