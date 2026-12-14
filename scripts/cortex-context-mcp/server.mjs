#!/usr/bin/env node
import '../action-log/tap.mjs';
import { request as httpRequest } from 'node:http';
import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { CallToolRequestSchema, ListToolsRequestSchema } from '@modelcontextprotocol/sdk/types.js';

const MAX_GUIDE_BYTES = 64 * 1024;
const FETCH_TIMEOUT_MS = 4_000;
// Guides are read before acting and the model stops when a guide is
// unavailable, so a host that is briefly busy (turn startup, a dev-server
// compile) must not turn into a refusal. Stays well under provider MCP limits.
const GUIDE_FETCH_TIMEOUT_MS = 20_000;
// A question is intentionally a blocking MCP call. Keep the local HTTP
// request alive long enough for the documented five-minute user-response
// check plus transport/UI margin, while still giving the child a bounded
// failure mode.
const QUESTION_REQUEST_TIMEOUT_MS = 10 * 60 * 1_000;
const NAME_PATTERN = /^[a-z0-9-]{1,64}$/;
const TURN_ID_PATTERN = /^[A-Za-z0-9._:-]{1,512}$/;
// Mirrors MEMORY_KINDS in lib/memory/types.ts. Kept as a literal because this
// file is plain ESM spawned outside the bundle and cannot import from lib/.
const MEMORY_KINDS = ['preference', 'decision', 'constraint', 'fact', 'reference'];
const origin = normalizeOrigin(process.env.CORTEX_CAPABILITY_ORIGIN || '');
const surface = process.env.CORTEX_CAPABILITY_SURFACE === 'builder' ? 'builder' : 'cortex';
const guides = parseGuides(process.env.CORTEX_CAPABILITY_GUIDES || '[]');
const guideByName = new Map(guides.map((guide) => [guide.name, guide]));
const questionTurnId = normalizeTurnId(process.env.CORTEX_QUESTION_TURN_ID || '');
// A Codex session process serves many turns: it holds a lease instead of a
// turn id and names each call's thread/turn from the `_meta` Codex sends.
const questionLease = /^[a-f0-9]{64}$/.test(process.env.CORTEX_QUESTION_LEASE || '') ? process.env.CORTEX_QUESTION_LEASE : null;
const questionOrigin = questionTurnId || questionLease ? normalizeOrigin(process.env.CORTEX_QUESTION_BASE_URL || '') : null;
// The turn id is a capability routing value, not a tool argument. Requiring
// the same loopback origin prevents this child from being repurposed as a
// caller for another local service.
const questionEndpoint = questionOrigin && questionOrigin === origin ? questionOrigin : null;
// Guide-only profile for backends that cannot host memory mutation or question
// routing (Muse subscription): the same reader, but only the two guide tools.
// Memory and question tools stay unavailable even if their env is present.
const guideOnly = process.env.CORTEX_CONTEXT_GUIDE_ONLY === '1';

// Long-term memory is scoped by project directory. The CLI spawns this server
// with its own cwd, which is the session's working directory, so the slug can be
// derived here instead of being threaded through every engine's spawn path.
// cwdToSlug (lib/sessions.ts) is the same encoding every engine uses.
const projectSlug = process.cwd().replace(/[^a-zA-Z0-9]/g, '-');

if (!origin) {
  console.error('Cortex capability reader requires a loopback origin.');
  process.exit(1);
}

const server = new Server(
  { name: 'cortex-context', version: '1.0.0' },
  {
    capabilities: { tools: {} },
    instructions: [
      guideOnly
        ? `These tools expose trusted, product-scoped Cortex capability guides for the ${surface} surface.`
        : `These tools expose trusted, product-scoped Cortex capability guides for the ${surface} surface, plus this user's long-term memory.`,
      'Read the relevant guide before acting in that capability area. Guide names are allowlisted; no arbitrary file or URL can be read.',
      'Live browser, repository, account, confirmation, and job state must still be read from the owning product tool rather than inferred from a guide.',
      ...(guideOnly ? [] : [
        'Memory holds beliefs carried across sessions. Relevant ones are already injected into your prompt; search only when you need more, or need the history behind one.',
        ...(surface === 'cortex' ? ['notification_settings_* tools change where Cortex popups appear and which sound they play, when the user asks in chat or by voice.'] : []),
      ]),
    ].join(' '),
  },
);

const CAPABILITY_TOOLS = guides.length ? [
  {
    name: 'list_capabilities',
    description: 'List the compact capability guides available for this Cortex product surface.',
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    inputSchema: { type: 'object', additionalProperties: false, properties: {} },
  },
  {
    name: 'read_capability',
    description: 'Read one trusted capability guide before acting in that area. Accepts only a name returned by list_capabilities.',
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    inputSchema: {
      type: 'object',
      additionalProperties: false,
      properties: {
        name: {
          type: 'string',
          enum: guides.map((guide) => guide.name),
          description: 'Allowlisted capability guide name.',
        },
      },
      required: ['name'],
    },
  },
] : [];

const MEMORY_TOOLS = guideOnly ? [] : [
  {
    name: 'memory_search',
    description: 'Search long-term memory for beliefs carried across sessions with this user. The most relevant ones are already in your prompt — use this to look deeper, or to see what a belief replaced.',
    inputSchema: {
      type: 'object',
      additionalProperties: false,
      properties: {
        query: { type: 'string', description: 'What to look for, in the user\'s own words.' },
        include_superseded: {
          type: 'boolean',
          description: 'Include beliefs that a later one replaced, to see how a decision changed. Default false.',
        },
        limit: { type: 'number', description: 'Maximum results, 1-25. Default 10.' },
      },
      required: ['query'],
    },
  },
  {
    name: 'memory_write',
    description: 'Record one durable belief when the user states a preference, decision, constraint, or a fact that will matter in later sessions. Do not record task status, what you just did, or anything readable from the code.',
    inputSchema: {
      type: 'object',
      additionalProperties: false,
      properties: {
        subject: { type: 'string', description: 'Short dotted topic key for contradiction detection, e.g. "tooling.package-manager".' },
        kind: { type: 'string', enum: MEMORY_KINDS, description: 'What sort of belief this is.' },
        claim: { type: 'string', description: 'ONE sentence stating the belief.' },
        why: { type: 'string', description: 'The reason behind it, when the user gave one.' },
        scope: {
          type: 'string',
          enum: ['project', 'global'],
          description: '"global" for facts about the user that follow them everywhere; "project" (default) for anything tied to this codebase.',
        },
      },
      required: ['subject', 'kind', 'claim'],
    },
  },
  {
    name: 'memory_forget',
    description: 'Retire a belief that is no longer true, by id from memory_search. The record is kept for audit but stops being recalled.',
    inputSchema: {
      type: 'object',
      additionalProperties: false,
      properties: {
        id: { type: 'string', description: 'Memory id from memory_search.' },
        reason: { type: 'string', description: 'Why it is no longer true.' },
      },
      required: ['id'],
    },
  },
];

const QUESTION_TOOLS = !guideOnly && questionEndpoint ? [
  {
    name: 'ask_user_question',
    description: 'Use when you need the user to choose or clarify something. The call waits until the user answers or dismisses it.',
    inputSchema: {
      type: 'object',
      additionalProperties: false,
      properties: {
        questions: {
          type: 'array',
          minItems: 1,
          items: {
            type: 'object',
            additionalProperties: false,
            properties: {
              question: { type: 'string', minLength: 1 },
              header: { type: 'string' },
              multiSelect: { type: 'boolean' },
              options: {
                type: 'array',
                minItems: 1,
                items: {
                  type: 'object',
                  additionalProperties: false,
                  properties: {
                    label: { type: 'string', minLength: 1 },
                    description: { type: 'string' },
                  },
                  required: ['label'],
                },
              },
            },
            required: ['question', 'options'],
          },
        },
      },
      required: ['questions'],
    },
  },
] : [];

// Mirrors the settings in electron/task-notification-preferences-main.js.
const NOTIFICATION_PLACEMENTS = ['auto', 'top-right', 'top-left', 'bottom-right', 'bottom-left'];
const NOTIFICATION_SOUNDS = ['none', 'chime', 'pulse', 'bell', 'custom'];
const NOTIFICATION_KINDS = ['task_completed', 'approval_required', 'question_required', 'app_alert'];

// The user's own desktop settings: offered on the Cortex surface only.
const NOTIFICATION_TOOLS = !guideOnly && surface === 'cortex' ? [
  {
    name: 'notification_settings_get',
    description: 'Read the user\'s Cortex notification settings: where popups appear, the alert sound and volume, how long app alerts stay, which kinds are on, and whether apps may style their own alerts. Call before describing or changing them.',
    inputSchema: { type: 'object', additionalProperties: false, properties: {} },
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
  },
  {
    name: 'notification_settings_update',
    description: 'Change the user\'s Cortex notification settings when they ask, in chat or by voice ("put popups top left", "use the bell, quieter", "mute alert sounds", "keep alerts up longer", "turn off app alerts"). Send only what the user asked to change. Afterwards call notification_preview so they can see and hear it, then say in one short sentence what changed.',
    inputSchema: {
      type: 'object',
      additionalProperties: false,
      properties: {
        placement: { type: 'string', enum: NOTIFICATION_PLACEMENTS, description: 'Where in-app popups appear. auto keeps them beside the browser pane and above the message box.' },
        sound: { type: 'string', enum: NOTIFICATION_SOUNDS, description: 'Alert sound. custom is the imported file (see notification_sound_import); it only works once one has been imported.' },
        volume: { type: 'number', minimum: 0, maximum: 1, description: 'Sound volume, 0 to 1 (0.5 = half).' },
        alertDurationSec: { type: 'integer', minimum: 4, maximum: 30, description: 'Seconds an app alert popup stays on screen.' },
        kinds: {
          type: 'object',
          additionalProperties: false,
          description: 'Turn kinds of notification on (true) or off (false). app_alert = alerts from installed apps such as fomo.',
          properties: Object.fromEntries(NOTIFICATION_KINDS.map((kind) => [kind, { type: 'boolean' }])),
        },
        whenFocused: { type: 'string', enum: ['off', 'other-sessions', 'all'], description: 'Whether to notify while Cortex is focused: never, only for other chats, or always.' },
        focusedStyle: { type: 'string', enum: ['in-app', 'system'], description: 'While Cortex is focused, show an in-app popup or a system notification.' },
        allowAppStyling: { type: 'boolean', description: 'Whether apps may pick the placement, sound and duration of their own alerts.' },
      },
    },
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
  },
  {
    name: 'notification_sound_import',
    description: 'Import an audio file from this computer as the user\'s custom notification sound and switch to it, when the user asks ("use ~/Music/ding.mp3 as my alert sound"). Only MP3, WAV, M4A or OGG up to 2 MB. There is one custom sound: importing replaces the previous one. Use the exact path the user gave or one you found in the folder they named; never pick a file on your own. Afterwards call notification_preview.',
    inputSchema: {
      type: 'object',
      additionalProperties: false,
      properties: {
        path: { type: 'string', maxLength: 4096, description: 'Absolute path (or ~/...) of the audio file.' },
        name: { type: 'string', maxLength: 80, description: 'Name shown in Settings. Defaults to the file name.' },
      },
      required: ['path'],
    },
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
  },
  {
    name: 'notification_preview',
    description: 'Show a sample popup and play the sound with the current notification settings, so the user can check a change. Optional title and body, written in the user\'s language.',
    inputSchema: {
      type: 'object',
      additionalProperties: false,
      properties: {
        title: { type: 'string', maxLength: 80 },
        body: { type: 'string', maxLength: 300, description: 'Up to 4 lines.' },
      },
    },
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
  },
] : [];

server.setRequestHandler(ListToolsRequestSchema, async () => ({
  tools: [...CAPABILITY_TOOLS, ...MEMORY_TOOLS, ...QUESTION_TOOLS, ...NOTIFICATION_TOOLS],
}));

server.setRequestHandler(CallToolRequestSchema, async (request) => {
  const { name, arguments: args = {} } = request.params;
  if (guideOnly && name !== 'list_capabilities' && name !== 'read_capability') {
    throw new Error('This guide-only Cortex context exposes list_capabilities and read_capability only.');
  }
  if (name === 'list_capabilities') {
    return textResult(JSON.stringify({ surface, capabilities: guides }, null, 2));
  }
  if (name === 'read_capability') {
    const guideName = typeof args.name === 'string' ? args.name.trim() : '';
    if (!NAME_PATTERN.test(guideName) || !guideByName.has(guideName)) {
      throw new Error('Unknown or unavailable capability guide. Call list_capabilities for valid names.');
    }
    return readCapability(guideName);
  }
  if (name === 'memory_search') return memorySearch(args);
  if (name === 'memory_write') return memoryWrite(args);
  if (name === 'memory_forget') return memoryForget(args);
  if (name === 'ask_user_question') return askUserQuestion(args, request.params._meta);
  if (NOTIFICATION_TOOLS.some((tool) => tool.name === name)) return notificationTool(name, args);
  throw new Error(`Unknown tool: ${name}`);
});

await server.connect(new StdioServerTransport());

function normalizeOrigin(value) {
  try {
    const url = new URL(value);
    const hostname = url.hostname.toLowerCase();
    if (url.username || url.password || url.protocol !== 'http:' || !['127.0.0.1', 'localhost', '::1', '[::1]'].includes(hostname)) return null;
    return url.origin;
  } catch {
    return null;
  }
}

function parseGuides(value) {
  try {
    const parsed = JSON.parse(value);
    if (!Array.isArray(parsed)) return [];
    const seen = new Set();
    return parsed.flatMap((entry) => {
      const name = typeof entry?.name === 'string' ? entry.name.trim() : '';
      const description = typeof entry?.description === 'string' ? entry.description.trim().slice(0, 500) : '';
      if (!NAME_PATTERN.test(name) || !description || seen.has(name)) return [];
      seen.add(name);
      return [{ name, description }];
    });
  } catch {
    return [];
  }
}

function normalizeTurnId(value) {
  return TURN_ID_PATTERN.test(value) ? value : null;
}

async function readCapability(name) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), GUIDE_FETCH_TIMEOUT_MS);
  try {
    const response = await fetch(`${origin}/api/cortex-skills/${encodeURIComponent(name)}?surface=${surface}`, {
      headers: { Accept: 'text/markdown' },
      signal: controller.signal,
    });
    if (!response.ok) {
      return textResult(`Capability guide ${name} is unavailable (HTTP ${response.status}).`, true);
    }
    const declaredLength = Number(response.headers.get('content-length') || 0);
    if (declaredLength > MAX_GUIDE_BYTES) {
      return textResult(`Capability guide ${name} exceeds the ${MAX_GUIDE_BYTES}-byte limit.`, true);
    }
    const text = await readBoundedText(response);
    if (text === null) {
      return textResult(`Capability guide ${name} exceeds the ${MAX_GUIDE_BYTES}-byte limit.`, true);
    }
    return textResult(text);
  } catch (error) {
    const message = error?.name === 'AbortError'
      ? `Capability guide ${name} timed out.`
      : `Capability guide ${name} could not be read.`;
    return textResult(message, true);
  } finally {
    clearTimeout(timer);
  }
}

// ── Long-term memory ───────────────────────────────────────────────────────
// All three tools proxy to the app's own loopback API (the same trust boundary
// readCapability uses) so scoring, reconciliation and the never-overwrite rule
// live in one place — lib/memory — rather than being reimplemented here.

async function memorySearch(args) {
  const query = typeof args.query === 'string' ? args.query.trim() : '';
  if (!query) return textResult('memory_search requires a query.', true);
  const params = new URLSearchParams({ q: query, project: projectSlug });
  if (args.include_superseded === true) params.set('superseded', '1');
  const limit = Number(args.limit);
  if (Number.isFinite(limit)) params.set('limit', String(Math.min(25, Math.max(1, Math.round(limit)))));

  const data = await memoryFetch(`/api/memory/search?${params}`, { method: 'GET' });
  if (!data.ok) return textResult(data.message, true);
  const records = Array.isArray(data.body?.records) ? data.body.records : [];
  if (!records.length) return textResult('No stored beliefs match that query.');
  return textResult(JSON.stringify(records, null, 2));
}

async function memoryWrite(args) {
  const subject = typeof args.subject === 'string' ? args.subject.trim() : '';
  const claim = typeof args.claim === 'string' ? args.claim.trim() : '';
  const kind = typeof args.kind === 'string' ? args.kind.trim().toLowerCase() : '';
  if (!subject || !claim || !MEMORY_KINDS.includes(kind)) {
    return textResult(`memory_write requires subject, claim, and kind (one of: ${MEMORY_KINDS.join(', ')}).`, true);
  }
  const scope = args.scope === 'global' ? 'global' : 'project';
  const data = await memoryFetch('/api/memory', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      subject,
      claim,
      kind,
      scope,
      why: typeof args.why === 'string' ? args.why.trim() : undefined,
      projectSlug: scope === 'project' ? projectSlug : undefined,
    }),
  });
  if (!data.ok) return textResult(data.message, true);
  const conflicts = Array.isArray(data.body?.conflicts) ? data.body.conflicts : [];
  if (conflicts.length) {
    // Surfaced rather than hidden: the model should tell the user that what it
    // just recorded contradicts something they said before.
    return textResult(`Recorded. This contradicts an earlier belief, which is now marked superseded (kept for audit):\n${JSON.stringify(conflicts, null, 2)}`);
  }
  return textResult(data.body?.reinforced ? 'Already known — reinforced the existing belief.' : 'Recorded.');
}

async function memoryForget(args) {
  const id = typeof args.id === 'string' ? args.id.trim() : '';
  if (!id) return textResult('memory_forget requires an id from memory_search.', true);
  const data = await memoryFetch(`/api/memory/${encodeURIComponent(id)}`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ forget: true, projectSlug }),
  });
  if (!data.ok) return textResult(data.message, true);
  return textResult('Retired. The record is kept for audit but will no longer be recalled.');
}

async function memoryFetch(pathname, init) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);
  try {
    const response = await fetch(`${origin}${pathname}`, { ...init, signal: controller.signal });
    const body = await response.json().catch(() => null);
    if (!response.ok) {
      return { ok: false, message: body?.error || `Memory request failed (HTTP ${response.status}).` };
    }
    return { ok: true, body };
  } catch (error) {
    const message = error?.name === 'AbortError' ? 'Memory request timed out.' : 'Memory is unavailable.';
    return { ok: false, message };
  } finally {
    clearTimeout(timer);
  }
}

async function notificationTool(name, args) {
  const request = name === 'notification_settings_get'
    ? ['/api/settings/notifications', { method: 'GET' }]
    : name === 'notification_settings_update'
      ? ['/api/settings/notifications', { method: 'PATCH', body: args }]
      : name === 'notification_sound_import'
        ? ['/api/settings/notifications/sound', { method: 'POST', body: args }]
        : ['/api/settings/notifications/preview', { method: 'POST', body: args }];
  const [pathname, { method, body }] = request;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS * 2);
  try {
    const response = await fetch(`${origin}${pathname}`, {
      method,
      signal: controller.signal,
      ...(body !== undefined ? { headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) } : {}),
    });
    const data = await response.json().catch(() => null);
    if (!response.ok) return textResult(data?.error || `Notification settings request failed (HTTP ${response.status}).`, true);
    return textResult(JSON.stringify(data?.preferences ? describePreferences(data.preferences) : data, null, 2));
  } catch (error) {
    return textResult(error?.name === 'AbortError' ? 'Notification settings request timed out.' : 'Notification settings are unavailable.', true);
  } finally {
    clearTimeout(timer);
  }
}

/** The settings as the model should talk about them; file ids stay out. */
function describePreferences(preferences) {
  const soundId = String(preferences.sound?.id || 'none');
  return {
    placement: preferences.placement,
    sound: soundId.startsWith('builtin:') ? soundId.slice('builtin:'.length) : soundId.startsWith('custom:') ? 'custom' : soundId,
    volume: preferences.sound?.volume,
    customSound: preferences.customSound?.displayName ?? null,
    alertDurationSec: preferences.alertDurationSec,
    kinds: preferences.kinds,
    whenFocused: preferences.whenFocused,
    focusedStyle: preferences.focusedStyle,
    allowAppStyling: preferences.allowAppStyling,
  };
}

function questionRouting(meta) {
  if (questionTurnId) return { turnId: questionTurnId };
  if (!questionLease) return null;
  const threadId = normalizeTurnId(typeof meta?.threadId === 'string' ? meta.threadId : '');
  const turnMetadata = meta?.['x-codex-turn-metadata'];
  const providerTurnId = normalizeTurnId(typeof turnMetadata?.turn_id === 'string' ? turnMetadata.turn_id : '');
  // A Claude CLI's `_meta` names no turn: the host resolves its lease alone and
  // refuses a Codex lease without one.
  return threadId && providerTurnId ? { lease: questionLease, threadId, providerTurnId } : { lease: questionLease };
}

async function askUserQuestion(args, meta) {
  const routing = questionRouting(meta);
  if (!questionEndpoint || !routing) return textResult('Question input is unavailable for this turn.', true);
  if (!isQuestionInput(args)) return textResult('ask_user_question requires one or more questions with options.', true);

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), QUESTION_REQUEST_TIMEOUT_MS);
  try {
    // Node's global fetch applies an independent headers timeout. A question
    // intentionally waits for a person, so use the native loopback client and
    // let this explicit abort controller remain the one timeout authority.
    const response = await postQuestionRequest(
      `${questionEndpoint}/api/questions/request`,
      { ...routing, questions: args.questions },
      controller.signal,
    );
    if (!response.ok) return textResult(response.body?.error || `Question request failed (HTTP ${response.status}).`, true);
    if (response.body?.answers === null) return textResult('User dismissed.');
    if (!isAnswerRecord(response.body?.answers)) return textResult('Question response was invalid.', true);
    return textResult(`User answered: ${JSON.stringify(response.body.answers)}`);
  } catch (error) {
    return textResult(error?.name === 'AbortError' ? 'Question request timed out.' : 'Question input is unavailable.', true);
  } finally {
    clearTimeout(timer);
  }
}

function postQuestionRequest(endpoint, payload, signal) {
  const body = JSON.stringify(payload);
  return new Promise((resolve, reject) => {
    const request = httpRequest(endpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Content-Length': Buffer.byteLength(body),
      },
      signal,
    }, (response) => {
      let raw = '';
      response.setEncoding('utf8');
      response.on('data', (chunk) => { raw += chunk; });
      response.once('error', reject);
      response.once('end', () => {
        let parsed = null;
        try { parsed = JSON.parse(raw); } catch { /* malformed loopback response fails below */ }
        resolve({
          ok: (response.statusCode || 0) >= 200 && (response.statusCode || 0) < 300,
          status: response.statusCode || 0,
          body: parsed,
        });
      });
    });
    request.once('error', reject);
    request.end(body);
  });
}

function isQuestionInput(value) {
  if (!value || typeof value !== 'object' || !Array.isArray(value.questions) || value.questions.length === 0) return false;
  try {
    return Buffer.byteLength(JSON.stringify(value.questions), 'utf8') <= MAX_GUIDE_BYTES;
  } catch {
    return false;
  }
}

function isAnswerRecord(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  return Object.entries(value).every(([question, answers]) => (
    typeof question === 'string'
    && question.length <= 4_000
    && Array.isArray(answers)
    && answers.every((answer) => typeof answer === 'string' && answer.length <= 4_000)
  ));
}

async function readBoundedText(response) {
  if (!response.body) return '';
  const reader = response.body.getReader();
  const chunks = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > MAX_GUIDE_BYTES) {
      await reader.cancel().catch(() => {});
      return null;
    }
    chunks.push(Buffer.from(value));
  }
  return Buffer.concat(chunks, total).toString('utf8');
}

function textResult(text, isError = false) {
  return { content: [{ type: 'text', text }], ...(isError ? { isError: true } : {}) };
}
