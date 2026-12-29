#!/usr/bin/env node
import '../action-log/tap.mjs';
import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { CallToolRequestSchema, ListToolsRequestSchema } from '@modelcontextprotocol/sdk/types.js';
import { AsyncLocalStorage } from 'node:async_hooks';
import { readCodexLease, resolveCodexLease } from '../codex-lease-client.mjs';
import { APPSTORE_TOOLS, APPSTORE_TOOL_NAMES, callAppStoreTool } from './appstore-tools.mjs';
import { MINI_APP_TOOLS, MINI_APP_TOOL_NAMES, callMiniAppTool } from './mini-app-tools.mjs';
import { CONVERSATION_TOOLS, CONVERSATION_TOOL_NAMES, callConversationTool } from './conversation-tools.mjs';
import { DOPAMINE_LINK_TOOLS, DOPAMINE_LINK_TOOL_NAMES, callDopamineLinkTool } from './dopamine-link-tools.mjs';
import { CORE_TOOLS, CORE_TOOL_NAMES, callCoreTool } from './core-tools.mjs';
import { IOS_SIMULATOR_TOOLS, IOS_SIMULATOR_TOOL_NAMES, callIosSimulatorTool } from './ios-simulator-tools.mjs';
import { ANDROID_EMULATOR_TOOLS, ANDROID_EMULATOR_TOOL_NAMES, callAndroidEmulatorTool } from './android-emulator-tools.mjs';
import { CLI_ANYTHING_TOOLS, CLI_ANYTHING_TOOL_NAMES, callCliAnythingTool } from './cli-anything-tools.mjs';
import { SIDE_CHAT_TOOLS, SIDE_CHAT_TOOL_NAMES, callSideChatTool } from './side-chat-tools.mjs';
import { SESSION_SETTINGS_TOOLS, SESSION_SETTINGS_TOOL_NAMES, callSessionSettingsTool } from './session-settings-tools.mjs';
import { MCP_MANAGEMENT_TOOLS, MCP_MANAGEMENT_TOOL_NAMES, callMcpManagementTool } from './mcp-management-tools.mjs';
import { SESSION_DELEGATION_TOOLS, SESSION_DELEGATION_TOOL_NAMES, callSessionDelegationTool } from './session-delegation-tools.mjs';
import { MESSENGER_TOOLS, MESSENGER_TOOL_NAMES, callMessengerTool } from './messenger-tools.mjs';
import { POINTER_CONTEXT_TOOLS, POINTER_CONTEXT_TOOL_NAMES, callPointerContextTool } from './pointer-context-tools.mjs';

const FETCH_TIMEOUT_MS = 15_000;
// Approval-gated browser calls wait for the user's Allow/Deny card. Stay under
// the Codex default 60 s MCP tool timeout so a slow decision returns a clear
// error instead of the provider abandoning the call.
const APPROVAL_FETCH_TIMEOUT_MS = 55_000;
// Cortex withdraws the card when this request ends, so say exactly that: the
// agent must not claim a request is still waiting for the user.
const APPROVAL_TIMEOUT_MESSAGE = 'No decision was made on the Cortex permission card within 55 seconds, so the card was withdrawn and nothing ran. Tell the user it timed out and ask them to watch for the card when you try again.';
const APPROVAL_GATED_ACTIONS = new Set([
  'devtools-evaluate', 'devtools-emulate', 'upload-file', 'handle-dialog', 'fill-form',
  'inject-run', 'inject-register', 'inject-register-css',
]);
const MAX_TEXT_CHARS = 96_000;
const origin = normalizeOrigin(process.env.CORTEX_CAPABILITY_ORIGIN || '');
const voiceSessionId = normalizeSessionId(process.env.CORTEX_REALTIME_VOICE_SESSION_ID || '');
const browserCapability = String(process.env.CORTEX_BROWSER_CAPABILITY || '').trim();
const hostCapability = String(process.env.CORTEX_CAPABILITY || '').trim();
const capabilitySessionId = normalizeSessionId(process.env.CORTEX_CAPABILITY_SESSION_ID || '');
const localLlmEnabled = !voiceSessionId && process.env.CORTEX_LOCAL_LLM_AGENT_ENABLED !== '0';
const DEVTOOLS_ONLY_ACTIONS = new Set(['devtools-read', 'devtools-evaluate', 'devtools-emulate', 'devtools-profile', 'devtools-cleanup', 'fill-form', 'upload-file', 'handle-dialog']);
const hostBrowserActions = parseBrowserActions(process.env.CORTEX_BROWSER_AGENT_ACTIONS || '[]');
const INJECTION_ACTIONS = new Set(['inject-run', 'inject-register', 'inject-register-css', 'inject-list', 'inject-remove']);
const browserActions = hostBrowserActions.filter((action) => !DEVTOOLS_ONLY_ACTIONS.has(action) && !INJECTION_ACTIONS.has(action));
const browserDevtoolsEnabled = process.env.CORTEX_BROWSER_DEVTOOLS_ENABLED === '1';
const envApprovalTurnId = normalizeSessionId(process.env.CORTEX_BROWSER_DEVTOOLS_APPROVAL_TURN_ID || '');
// A Codex session process holds a lease instead of a turn id; each call's turn
// is resolved from its `_meta` and visible to the call through `turnContext`.
const codexLease = readCodexLease(process.env.CORTEX_CODEX_LEASE);
const turnContext = new AsyncLocalStorage();
const hasApprovalAuthority = Boolean(envApprovalTurnId || codexLease);
const managementOnly = process.env.CORTEX_MCP_MANAGEMENT_ONLY === '1';
// A delegated subagent sees only this allowlist (the host routes enforce the same list).
const subagentLevel = Number(process.env.CORTEX_SUBAGENT_LEVEL || 0) || 0;
const subagentCanDelegate = process.env.CORTEX_SUBAGENT_CAN_DELEGATE === '1';
const rawWorkerGeneration = Number(process.env.CORTEX_MCP_WORKER_GENERATION || 1);
const workerGeneration = Number.isSafeInteger(rawWorkerGeneration) && rawWorkerGeneration > 0 ? rawWorkerGeneration : 1;
const SUBAGENT_TOOLS = new Set([
  'brain_list', 'brain_read', 'brain_avatar_get', 'brain_selection_get', 'brain_preferences_get', 'brain_build_status',
  'capability_snapshot',
  'knowledge_search', 'knowledge_neighbors', 'knowledge_graph_status', 'usage_summary', 'usage_sessions', 'quota_status',
  'provider_cli_status', 'tooling_inventory', 'folder_list', 'cortex_update_status', 'council_preview',
  ...(subagentCanDelegate ? ['session_delegate_start', 'session_delegate_wait', 'session_delegate_read', 'session_delegate_cancel'] : []),
]);
function approvalTurnId() {
  return turnContext.getStore() ?? envApprovalTurnId;
}
const browserDevtoolsWorkspaceRoot = String(process.env.CORTEX_BROWSER_DEVTOOLS_WORKSPACE_ROOT || '').trim();
// File upload needs the turn's approval authority and a workspace to read from,
// but not DevTools mode: ordinary browsing turns must be able to attach files.
const browserUploadEnabled = hostBrowserActions.includes('upload-file')
  && Boolean(hasApprovalAuthority && browserDevtoolsWorkspaceRoot);
// Script injection needs only the turn's approval authority. It is independent
// of the Chrome DevTools add-on: every run/registration is approved in chat.
const browserInjectEnabled = hostBrowserActions.includes('inject-run') && Boolean(hasApprovalAuthority);
const browserTargetInputSchema = {
  type: 'object',
  additionalProperties: false,
  properties: {
    x: { type: 'number' },
    y: { type: 'number' },
    ref: { type: 'string', pattern: '^e[1-9]\\d*-\\d+$' },
    selector: { type: 'string', minLength: 1, maxLength: 512 },
    matchIndex: { type: 'integer', minimum: 0, maximum: 10000 },
  },
};
const browserWaitInputSchema = {
  type: 'object',
  additionalProperties: false,
  properties: {
    selector: { type: 'string', minLength: 1, maxLength: 512 },
    text: { type: 'string', minLength: 1, maxLength: 200 },
    urlContains: { type: 'string', minLength: 1, maxLength: 2000 },
    state: { type: 'string', enum: ['load', 'network-idle'] },
    absent: { type: 'boolean' },
    timeoutMs: { type: 'integer', minimum: 0, maximum: 10000 },
  },
};

if (!origin) {
  console.error('Cortex MCP requires a loopback Cortex origin.');
  process.exit(1);
}
if (process.env.CORTEX_MCP_TEST_CRASH_ALL_GENERATIONS === '1') process.exit(88);
if (process.env.CORTEX_MCP_TEST_CRASH_BEFORE_CONNECT === '1' && workerGeneration === 1) process.exit(87);

const tools = [
  {
    name: 'capability_snapshot',
    description: 'Read the authoritative live tool inventory of this Cortex MCP worker. Use it before claiming a Cortex capability is unavailable; a stopped Browser is available on demand and starts through browser_navigate.',
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    inputSchema: { type: 'object', additionalProperties: false, properties: {} },
  },
  ...IOS_SIMULATOR_TOOLS,
  ...ANDROID_EMULATOR_TOOLS,
  ...(hostCapability && hasApprovalAuthority ? CLI_ANYTHING_TOOLS : []),
  ...(hostCapability && hasApprovalAuthority ? CONVERSATION_TOOLS : []),
  ...(hostCapability && hasApprovalAuthority ? APPSTORE_TOOLS : []),
  ...(hostCapability && hasApprovalAuthority && process.env.CORTEX_DOPAMINE_LINK_ENABLED === '1' ? DOPAMINE_LINK_TOOLS : []),
  ...(!voiceSessionId && hostCapability && hasApprovalAuthority ? MINI_APP_TOOLS : []),
  ...(hostCapability && hasApprovalAuthority ? CORE_TOOLS : []),
  ...(hostCapability && hasApprovalAuthority ? SIDE_CHAT_TOOLS : []),
  ...(hostCapability && hasApprovalAuthority ? MESSENGER_TOOLS : []),
  ...(!voiceSessionId && hostCapability && hasApprovalAuthority ? SESSION_DELEGATION_TOOLS : []),
  ...(!voiceSessionId && hostCapability && hasApprovalAuthority ? SESSION_SETTINGS_TOOLS : []),
  // Whether the session allows it is checked per call (the switch can change
  // while a held provider process keeps this worker alive).
  ...(process.platform === 'darwin' && !subagentLevel && !voiceSessionId && hostCapability && hasApprovalAuthority ? POINTER_CONTEXT_TOOLS : []),
  // Voice may look; adding and removing servers needs a typed turn.
  ...(!subagentLevel && hostCapability && hasApprovalAuthority
    ? MCP_MANAGEMENT_TOOLS.filter((item) => !voiceSessionId || item.name === 'mcp_list') : []),
  ...(!voiceSessionId && hasApprovalAuthority ? [{
    name: 'session_handoff',
    description: 'Queue a fork or transcript continuation in another local provider after this turn finishes. Forks carry completed visible text only, not tool calls, reasoning or attachments. Summarize needed state in prompt, call once, then send a brief final reply confirming it is queued.',
    inputSchema: {
      type: 'object', additionalProperties: false,
      properties: {
        targetProvider: { type: 'string', enum: ['claude', 'codex', 'meta', 'local', 'antigravity', 'grok', 'kimi'] },
        mode: { type: 'string', enum: ['fork', 'continue'] },
        prompt: { type: 'string', maxLength: 4000 },
        autoStart: { type: 'boolean' },
      }, required: ['targetProvider'],
    },
  }] : []),
  ...(!voiceSessionId && hasApprovalAuthority ? [{
    name: 'session_usage',
    description: 'Read only this active local session\'s token usage and latest completed assistant message using the Usage dashboard scanner. Unsupported providers return an explicit reason. Cost is estimated API-equivalent USD, not a subscription charge.',
    inputSchema: {
      type: 'object', additionalProperties: false,
      properties: { scope: { type: 'string', enum: ['session', 'last-message', 'both'] } },
    },
  }] : []),
  {
    name: 'browser_command',
    description: 'Run a trusted Cortex Internal Browser command. The endpoint and headers are fixed by Cortex; only documented agent actions are accepted.',
    inputSchema: {
      type: 'object',
      additionalProperties: false,
      properties: {
        action: { type: 'string', enum: browserActions },
        payload: { type: 'object', additionalProperties: true },
      },
      required: ['action'],
    },
  },
  ...(browserDevtoolsEnabled && hasApprovalAuthority ? [
    {
      name: 'browser_devtools_read',
      description: 'Read bounded DevTools data from the visible Cortex Internal Browser page: accessibility tree, computed styles, or performance metrics.',
      inputSchema: {
        type: 'object', additionalProperties: false,
        properties: {
          kind: { type: 'string', enum: ['accessibility', 'computed-style', 'metrics'] },
          pageId: { type: 'string' },
          selector: { type: 'string', maxLength: 512 },
          properties: { type: 'array', maxItems: 64, items: { type: 'string', maxLength: 120 } },
        }, required: ['kind'],
      },
    },
    {
      name: 'browser_devtools_evaluate',
      description: 'Run an approved JavaScript function in the selected visible Cortex Browser page. This can read signed-in page state and always requests one-shot approval.',
      inputSchema: {
        type: 'object', additionalProperties: false,
        properties: {
          pageId: { type: 'string' },
          functionDeclaration: { type: 'string', minLength: 1, maxLength: 32768 },
          arguments: { type: 'array', maxItems: 64 },
        }, required: ['functionDeclaration'],
      },
    },
    {
      name: 'browser_devtools_emulate',
      description: 'Apply or reset approved CPU, network, geolocation, user-agent, color, viewport, touch, and header emulation for the visible Cortex Browser page.',
      inputSchema: {
        type: 'object', additionalProperties: false,
        properties: {
          pageId: { type: 'string' }, reset: { type: 'boolean' }, cpuRate: { type: 'number', minimum: 1, maximum: 20 },
          geolocation: { type: 'object', additionalProperties: false, properties: { latitude: { type: 'number' }, longitude: { type: 'number' } }, required: ['latitude', 'longitude'] },
          userAgent: { type: 'string', maxLength: 1024 }, colorScheme: { type: 'string', enum: ['dark', 'light', 'auto'] },
          viewport: { type: 'object', additionalProperties: false, properties: { width: { type: 'integer', minimum: 100, maximum: 3840 }, height: { type: 'integer', minimum: 100, maximum: 2160 }, deviceScaleFactor: { type: 'number', minimum: 0.5, maximum: 4 }, mobile: { type: 'boolean' }, touch: { type: 'boolean' } }, required: ['width', 'height'] },
          extraHeaders: { type: 'object', additionalProperties: { type: 'string', maxLength: 2048 }, maxProperties: 32 },
        },
      },
    },
    {
      name: 'browser_devtools_profile',
      description: 'Read metrics, record a bounded performance trace, or capture an approved heap snapshot from the visible Cortex Browser page. Lighthouse is isolated-Chrome only.',
      inputSchema: {
        type: 'object', additionalProperties: false,
        properties: { pageId: { type: 'string' }, action: { type: 'string', enum: ['metrics', 'trace-start', 'trace-stop', 'heap-snapshot'] } },
        required: ['action'],
      },
    },
    {
      name: 'browser_devtools_form',
      description: 'Fill multiple fields, upload approved workspace files, or handle a JavaScript dialog in the visible Cortex Browser page.',
      inputSchema: {
        type: 'object', additionalProperties: false,
        properties: {
          pageId: { type: 'string' }, action: { type: 'string', enum: ['fill-form', 'upload-file', 'handle-dialog'] },
          fields: { type: 'array', minItems: 1, maxItems: 32, items: { type: 'object', additionalProperties: false, properties: { selector: { type: 'string', minLength: 1, maxLength: 512 }, value: { type: 'string', maxLength: 2000 } }, required: ['selector', 'value'] } },
          selector: { type: 'string', maxLength: 512 }, files: { type: 'array', minItems: 1, maxItems: 10, items: { type: 'string' } },
          accept: { type: 'boolean' }, promptText: { type: 'string', maxLength: 2000 },
        }, required: ['action'],
      },
    },
  ] : []),
  ...(browserInjectEnabled ? [
    {
      name: 'browser_inject',
      description: [
        'Inject JavaScript or CSS into the visible, signed-in Cortex Browser (http/https pages only, main frame only).',
        'run: execute `source` once in a page and return its JSON result. `source` is the body of an async function: use `return` to send back a value; it must finish within 10 s.',
        'register: keep `source` applied to every page whose URL matches `urlPattern` (for example https://*.example.com/app/*), including reloads, navigations and pages opened later, until removed or `ttlMinutes` (default 720, max 1440) expires. Registered scripts run once per document and their return value is discarded.',
        'register_css: same for a stylesheet in `css`.',
        'list / remove: show or remove this session\'s registrations (remove takes injectionId or all:true).',
        'world "isolated" (default) hides your code from the page but shares its DOM; use "main" only when you must read or patch page JavaScript globals.',
        'runAt "document-end" (default) runs after the DOM is parsed; "document-start" runs before page scripts but is suspended while native DevTools is open.',
        'The user approves every run and registration in chat and sees the script. Never inject code that reads or sends cookies, tokens or passwords.',
        'Session bridge (register only, isolated + document-end): pass `bridge` to let the script ask THIS chat session for a decision and act on it.',
        'The script gets a local `cortex.ask({ key, vars, capture, maxAgeSec })` that resolves to { ok: true, data, text, requestId, requestedAt, completedAt } or { ok: false, code, error }.',
        'Cortex resumes this session with bridge.promptTemplate plus `vars` wrapped as untrusted page data (the script cannot change the prompt); with bridge.responseSchema the answer must be JSON matching it (supported keywords: type, properties, required, enum, minimum, maximum, maxLength, items, maxItems, additionalProperties, description) and `data` holds the validated value.',
        '`capture: "viewport"` or `{ selector }` attaches a host-taken screenshot when bridge.allowCapture is true. `key` de-duplicates pending requests; results older than `maxAgeSec` fail as "stale". Bridge turns run one at a time per session, wait while you are busy, and deny every tool approval.',
        'Bound risky decisions in the schema (enum, maximum), start with a dry-run that only displays the decision, and skip items the user wrote themselves to avoid reply loops.',
      ].join(' '),
      inputSchema: {
        type: 'object',
        additionalProperties: false,
        properties: {
          action: { type: 'string', enum: ['run', 'register', 'register_css', 'list', 'remove'] },
          source: { type: 'string', minLength: 1, maxLength: 32768 },
          css: { type: 'string', minLength: 1, maxLength: 65536 },
          urlPattern: { type: 'string', minLength: 1, maxLength: 512 },
          world: { type: 'string', enum: ['isolated', 'main'] },
          runAt: { type: 'string', enum: ['document-end', 'document-start'] },
          ttlMinutes: { type: 'integer', minimum: 1, maximum: 1440 },
          pageId: { type: 'string', description: 'run only: target page; defaults to the active page.' },
          injectionId: { type: 'string' },
          all: { type: 'boolean' },
          bridge: {
            type: 'object',
            additionalProperties: false,
            description: 'register only: let the script call cortex.ask() to resume this session and receive its (schema-validated) answer.',
            properties: {
              promptTemplate: { type: 'string', minLength: 1, maxLength: 4000, description: 'Fixed instruction sent with every request; the page only supplies data.' },
              responseSchema: { type: 'object', description: 'JSON Schema subset the answer must match; omit for a plain-text answer.' },
              allowCapture: { type: 'boolean', description: 'Allow cortex.ask({ capture }) screenshots. Default false.' },
              minIntervalSec: { type: 'integer', minimum: 0, maximum: 86400 },
              ratePerHour: { type: 'integer', minimum: 1, maximum: 120 },
              maxPending: { type: 'integer', minimum: 1, maximum: 5 },
              timeoutSec: { type: 'integer', minimum: 30, maximum: 900 },
              maxVarsBytes: { type: 'integer', minimum: 256, maximum: 32768 },
            },
            required: ['promptTemplate'],
          },
        },
        required: ['action'],
      },
    },
  ] : []),
  ...(browserUploadEnabled ? [
    {
      name: 'browser_upload_file',
      description: 'Upload session-workspace files into the Cortex Browser page yourself; never ask the user to pick the file. Target either the <input type="file"> (hidden is fine) or the control that opens the file picker (Upload button, avatar, drop zone): Cortex clicks it, intercepts the chooser, and fills it, so no native dialog appears. Use this instead of browser_act click on upload controls. The user approves each upload in chat. Copy files into the workspace first if they live elsewhere; credential/key files are refused.',
      inputSchema: {
        type: 'object', additionalProperties: false,
        properties: {
          ref: { type: 'string', pattern: '^e[1-9]\\d*-\\d+$', description: 'Ephemeral ref from browser_read elements.' },
          selector: { type: 'string', minLength: 1, maxLength: 512, description: 'CSS target (file input or the control that opens the picker).' },
          matchIndex: { type: 'integer', minimum: 0, maximum: 10000 },
          x: { type: 'number', description: 'Viewport x of the upload control; pair with y.' },
          y: { type: 'number', description: 'Viewport y of the upload control; pair with x.' },
          files: { type: 'array', minItems: 1, maxItems: 10, items: { type: 'string', minLength: 1 }, description: 'Absolute or workspace-relative file paths.' },
          pageId: { type: 'string', description: 'Optional browser page target.' },
        },
        required: ['files'],
      },
    },
  ] : []),
  {
    name: 'browser_status',
    description: 'Read lightweight Cortex Internal Browser status, page/tab metadata, viewport, popups, and attached context without screenshot pixels.',
    inputSchema: { type: 'object', additionalProperties: false, properties: {} },
  },
  {
    name: 'browser_read',
    description: 'Read the current page as text, a bounded DOM element index, pixels, browser context, or diagnostics. Prefer elements before guessing coordinates.',
    inputSchema: {
      type: 'object',
      additionalProperties: false,
      properties: {
        kind: {
          type: 'string',
          enum: ['page_text', 'elements', 'screenshot', 'context', 'network', 'console', 'diagnostics'],
        },
        maxChars: { type: 'integer', minimum: 1000, maximum: 24000, description: 'page_text only; defaults to 24000.' },
        limit: { type: 'integer', minimum: 1, maximum: 200, description: 'elements (max 100) or diagnostics.' },
        pageId: { type: 'string', description: 'Optional page target or diagnostics page filter.' },
        selector: { type: 'string', maxLength: 512, description: 'elements only; optional CSS candidate selector.' },
        text: { type: 'string', maxLength: 200, description: 'elements only; optional accessible-name substring.' },
        role: { type: 'string', maxLength: 80, description: 'elements only; optional explicit or implicit role.' },
        urlContains: { type: 'string', description: 'Optional diagnostics URL substring filter.' },
        resourceType: { type: 'string', description: 'Optional network resource-type filter.' },
        method: { type: 'string', description: 'Optional network HTTP-method filter.' },
        status: { type: 'integer', minimum: 100, maximum: 599, description: 'Optional network HTTP-status filter.' },
        type: { type: 'string', description: 'Optional combined-diagnostics event-type filter.' },
        level: { type: 'string', description: 'Optional console severity filter.' },
      },
      required: ['kind'],
      allOf: [{
        if: { properties: { kind: { const: 'elements' } }, required: ['kind'] },
        then: { properties: { limit: { type: 'integer', minimum: 1, maximum: 100 } } },
      }],
    },
  },
  {
    name: 'browser_navigate',
    description: 'Start or navigate the Cortex Internal Browser and manage its pages. A stopped browser is started by navigate; it is not unavailable. If expected content is missing (sites hide panels on narrow layouts), use set_viewport with width 1440, read again, then set_viewport with reset.',
    inputSchema: {
      type: 'object',
      additionalProperties: false,
      properties: {
        action: { type: 'string', enum: ['navigate', 'new_page', 'activate_page', 'close_page', 'back', 'forward', 'reload', 'focus', 'auth_fallback', 'stop', 'set_viewport'] },
        url: { type: 'string', description: 'Required for navigate; optional for new_page.' },
        width: { type: 'integer', minimum: 320, maximum: 3840, description: 'set_viewport only; page layout width in CSS px, scaled to fit the panel. Stays until reset or the tab closes.' },
        reset: { type: 'boolean', description: 'set_viewport only; return to the panel width.' },
        pageId: { type: 'string', description: 'Required for activate_page and close_page.' },
        settle: { ...browserWaitInputSchema, description: 'navigate only; wait for one explicit condition before returning.' },
      },
      required: ['action'],
    },
  },
  {
    name: 'browser_act',
    description: 'Act on Cortex browser elements by ephemeral ref, CSS selector, or viewport coordinates. Re-query refs after navigation.',
    inputSchema: {
      type: 'object',
      additionalProperties: false,
      properties: {
        action: { type: 'string', enum: ['inspect', 'click', 'type', 'press', 'scroll', 'hover', 'select_option', 'drag', 'wait_for', 'batch'], description: '"batch" runs `actions` in order in ONE call (one model turn), stopping at the first error.' },
        actions: {
          type: 'array',
          minItems: 1,
          maxItems: 12,
          description: 'batch only. Each item takes the same fields as a single browser_act call (action, ref/selector/x/y, text, key, ...). Use for known sequences such as type, type, press Enter, wait_for. Refs are only valid until the page changes, so prefer selectors after a navigating step.',
          items: { type: 'object' },
        },
        x: { type: 'number', description: 'Viewport x; pair with y as one target mode.' },
        y: { type: 'number', description: 'Viewport y; pair with x as one target mode.' },
        ref: { type: 'string', pattern: '^e[1-9]\\d*-\\d+$', description: 'Ephemeral ref returned by browser_read elements.' },
        selector: { type: 'string', minLength: 1, maxLength: 512, description: 'CSS target, or wait condition for wait_for.' },
        matchIndex: { type: 'integer', minimum: 0, maximum: 10000, description: 'Optional selector match index.' },
        text: { type: 'string', maxLength: 2000, description: 'Required for type; also a wait_for condition (max 200).' },
        key: { type: 'string', description: 'Required for press.' },
        deltaX: { type: 'number', description: 'Horizontal scroll amount; defaults to 0.' },
        deltaY: { type: 'number', description: 'Required for scroll.' },
        addToContext: { type: 'boolean', description: 'Attach inspect/click target to conversation browser context.' },
        pageId: { type: 'string', description: 'Optional browser page target.' },
        value: { type: 'string', description: 'select_option only; exact native option value.' },
        label: { type: 'string', description: 'select_option only; exact native option label.' },
        index: { type: 'integer', minimum: 0, description: 'select_option only; zero-based native option index.' },
        from: { ...browserTargetInputSchema, description: 'drag only; origin target.' },
        to: { ...browserTargetInputSchema, description: 'drag only; destination target.' },
        steps: { type: 'integer', minimum: 1, maximum: 40, description: 'drag only; defaults to 12.' },
        urlContains: { type: 'string', minLength: 1, maxLength: 2000, description: 'wait_for only; URL substring.' },
        state: { type: 'string', enum: ['load', 'network-idle'], description: 'wait_for only.' },
        absent: { type: 'boolean', description: 'wait_for selector/text only; wait for disappearance.' },
        timeoutMs: { type: 'integer', minimum: 0, maximum: 10000, description: 'wait_for only; defaults to 5000.' },
        settle: { ...browserWaitInputSchema, description: 'click only; wait for one explicit condition before returning.' },
      },
      required: ['action'],
    },
  },
  {
    name: 'browser_context',
    description: 'Read, clear, or remove selected Cortex browser context. This does not clear browser data, cookies, extensions, or history.',
    inputSchema: {
      type: 'object',
      additionalProperties: false,
      properties: {
        action: { type: 'string', enum: ['read', 'clear', 'remove'] },
        id: { type: 'string', description: 'Required only for remove.' },
      },
      required: ['action'],
    },
  },
  ...(voiceSessionId ? [{
    name: 'voice_audio',
    description: 'Control audio for this active Cortex realtime voice call. Microphone unmute is intentionally unavailable and must be done manually by the user.',
    inputSchema: {
      type: 'object',
      additionalProperties: false,
      properties: {
        action: { type: 'string', enum: ['mute_microphone', 'deafen_output', 'undeafen_output'] },
      },
      required: ['action'],
    },
  }] : []),
  ...(localLlmEnabled ? [
    {
      name: 'local_llm_plan_install',
      description: 'Plan a Local LLM model installation without downloading or changing settings. Use this for natural-language requests to install a model; ask the user to confirm the returned plan before calling local_llm_confirm_install.',
      annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
      inputSchema: {
        type: 'object',
        additionalProperties: false,
        properties: {
          model: { type: 'string', description: 'Friendly model name or exact runtime-specific model ID, for example Qwen3.8-27B, qwen/qwen3.8-27b, or a curated Hugging Face GGUF mapping.' },
          runtime: { type: 'string', enum: ['auto', 'ollama', 'lmstudio', 'llamacpp'], description: 'Use auto only when the model/runtime mapping is unambiguous.' },
          quantization: { type: 'string', enum: ['auto', 'q4_k_m', 'q5', 'q6', 'q8', 'bf16'] },
          activate: { type: 'boolean', description: 'Set true only when the user explicitly asks to make the model active/default.' },
          sourceUrl: { type: 'string', description: 'Only use an allowlisted Hugging Face GGUF source for llama.cpp.' },
        },
        required: ['model'],
      },
    },
    {
      name: 'local_llm_confirm_install',
      description: 'Start an approved Local LLM installation in the background. Call only after the user explicitly confirms the exact plan; this downloads files and may start a runtime.',
      annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: false },
      inputSchema: {
        type: 'object',
        additionalProperties: false,
        properties: {
          planId: { type: 'string', description: 'The planId returned by local_llm_plan_install.' },
          confirmed: { type: 'boolean', const: true, description: 'Must be true only after explicit user confirmation.' },
        },
        required: ['planId', 'confirmed'],
      },
    },
    {
      name: 'local_llm_install_status',
      description: 'Read progress and verification state for a Local LLM install job returned by local_llm_confirm_install.',
      annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
      inputSchema: {
        type: 'object',
        additionalProperties: false,
        properties: { jobId: { type: 'string' } },
        required: ['jobId'],
      },
    },
    {
      name: 'local_llm_cancel_install',
      description: 'Cancel an active Local LLM installation job when the user explicitly asks to stop it.',
      annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: false },
      inputSchema: {
        type: 'object',
        additionalProperties: false,
        properties: { jobId: { type: 'string' } },
        required: ['jobId'],
      },
    },
  ] : []),
];

const server = new Server(
  { name: 'cortex', version: '1.0.0' },
  {
    capabilities: { tools: {} },
    instructions: [
      'These tools act on the first-party Cortex host. They do not control a provider-owned browser or Cortex Builder.',
      'The callable inventory and capability_snapshot are authoritative for this turn. Check them before claiming a Cortex capability is unavailable; available_on_demand remains usable when its UI is stopped.',
      'Use browser_read elements before acting, prefer its ephemeral refs over guessed coordinates, re-query after navigation, and use explicit waits before readback when pages update asynchronously.',
      voiceSessionId
        ? 'For voice audio, microphone mute is one-way from the model: only the user may manually unmute it. Output deafen and undeafen are allowed.'
        : '',
    ].filter(Boolean).join(' '),
  },
);
const hostRequest = request;

function visibleTools() {
  if (managementOnly) return tools.filter(item => MCP_MANAGEMENT_TOOL_NAMES.has(item.name));
  return subagentLevel ? tools.filter((item) => SUBAGENT_TOOLS.has(item.name)) : tools;
}

async function capabilitySnapshot() {
  const names = visibleTools().map((item) => item.name);
  const group = (id, predicate, availableState = 'registered') => {
    const groupTools = names.filter(predicate);
    return {
      id,
      state: groupTools.length ? availableState : 'excluded',
      tools: groupTools,
    };
  };
  const browser = group('internal-browser', (name) => name.startsWith('browser_'));
  if (browser.tools.length) {
    try {
      const status = await browserGet(false);
      browser.state = status?.running === true ? 'running' : 'available_on_demand';
      browser.running = status?.running === true;
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      browser.state = 'unavailable';
      browser.reason = /capability|401|403/i.test(message) ? 'capability_rejected' : 'host_unavailable';
    }
  }
  return {
    version: 1,
    server: 'cortex',
    state: 'ready',
    supervised: process.env.CORTEX_MCP_SUPERVISED === '1',
    workerGeneration,
    subagentLevel,
    approvalAuthority: hasApprovalAuthority,
    toolCount: names.length,
    tools: names,
    capabilities: [
      browser,
      group('knowledge-graph', (name) => name.startsWith('knowledge_')),
      group('conversation-and-session', (name) => /^(conversation_|transcript_|subagent_|session_|fork_|merge_|folder_|project_)/.test(name)),
      group('side-chat', (name) => name.startsWith('side_chat_')),
      group('messengers', (name) => MESSENGER_TOOL_NAMES.has(name)),
      group('delegation-and-council', (name) => name.startsWith('session_delegate_') || name.startsWith('council_')),
      group('app-store', (name) => name.startsWith('appstore_')),
      group('mini-apps', (name) => MINI_APP_TOOL_NAMES.has(name)),
      group('usage-and-provider-maintenance', (name) => /^(usage_|quota_|provider_cli_|cortex_update_)/.test(name)),
      group('local-llm', (name) => name.startsWith('local_llm_')),
      group('ios-simulator', (name) => name.startsWith('ios_simulator_')),
      group('android-emulator', (name) => name.startsWith('android_emulator_')),
      group('voice-audio', (name) => name === 'voice_audio'),
      group('cli-harness', (name) => name.startsWith('cli_harness_')),
      group('pointer-context', (name) => name === 'pointer_context'),
      { id: 'cortex-context', state: 'registered_separately', tools: [] },
    ],
    guidance: 'This snapshot and the callable tool inventory are authoritative for the current worker. Read the named Cortex capability guide before acting. Do not substitute shell, curl, or another browser for a missing first-party tool.',
  };
}

server.setRequestHandler(ListToolsRequestSchema, async () => ({ tools: visibleTools() }));
async function handleToolCall(request) {
  if (managementOnly && !MCP_MANAGEMENT_TOOL_NAMES.has(request.params.name)) throw new Error('This Muse worker exposes MCP management only.');
  if (subagentLevel && !SUBAGENT_TOOLS.has(request.params.name)) {
    throw new Error('This tool is not available to a delegated subagent. Ask the parent agent.');
  }
  if (IOS_SIMULATOR_TOOL_NAMES.has(request.params.name)) {
    return callIosSimulatorTool(request.params.name, request.params.arguments ?? {});
  }
  if (ANDROID_EMULATOR_TOOL_NAMES.has(request.params.name)) {
    return callAndroidEmulatorTool(request.params.name, request.params.arguments ?? {});
  }
  if (CLI_ANYTHING_TOOL_NAMES.has(request.params.name)) {
    return callCliAnythingTool(request.params.name, request.params.arguments ?? {}, {
      request: hostRequest, capability: hostCapability, turnId: approvalTurnId(),
    });
  }
  if (CONVERSATION_TOOL_NAMES.has(request.params.name)) {
    return callConversationTool(request.params.name, request.params.arguments ?? {}, {
      request: hostRequest, capability: hostCapability, turnId: approvalTurnId(),
    });
  }
  if (DOPAMINE_LINK_TOOL_NAMES.has(request.params.name) && process.env.CORTEX_DOPAMINE_LINK_ENABLED === '1') {
    return callDopamineLinkTool(request.params.name, request.params.arguments ?? {}, {
      request: hostRequest, capability: hostCapability, turnId: approvalTurnId(),
    });
  }
  if (APPSTORE_TOOL_NAMES.has(request.params.name)) {
    return callAppStoreTool(request.params.name, request.params.arguments ?? {}, {
      request: hostRequest, capability: hostCapability, turnId: approvalTurnId(),
    });
  }
  if (MINI_APP_TOOL_NAMES.has(request.params.name)) {
    return callMiniAppTool(request.params.name, request.params.arguments ?? {}, {
      request: hostRequest, capability: hostCapability, turnId: approvalTurnId(),
    });
  }
  if (CORE_TOOL_NAMES.has(request.params.name)) {
    return callCoreTool(request.params.name, request.params.arguments ?? {}, {
      request: hostRequest, capability: hostCapability, turnId: approvalTurnId(),
    });
  }
  if (SIDE_CHAT_TOOL_NAMES.has(request.params.name)) {
    return callSideChatTool(request.params.name, request.params.arguments ?? {}, {
      request: hostRequest, capability: hostCapability, turnId: approvalTurnId(),
    });
  }
  if (MESSENGER_TOOL_NAMES.has(request.params.name)) {
    return callMessengerTool(request.params.name, request.params.arguments ?? {}, {
      request: hostRequest, capability: hostCapability, turnId: approvalTurnId(),
    });
  }
  if (SESSION_SETTINGS_TOOL_NAMES.has(request.params.name)) {
    return callSessionSettingsTool(request.params.name, request.params.arguments ?? {}, {
      request: hostRequest, capability: hostCapability, turnId: approvalTurnId(),
    });
  }
  if (POINTER_CONTEXT_TOOL_NAMES.has(request.params.name)) {
    if (process.platform !== 'darwin' || subagentLevel || voiceSessionId || !hostCapability || !hasApprovalAuthority) {
      throw new Error('pointer_context is unavailable in this Cortex worker.');
    }
    return callPointerContextTool(request.params.name, request.params.arguments ?? {}, {
      request: hostRequest, capability: hostCapability, turnId: approvalTurnId(),
    });
  }
  if (MCP_MANAGEMENT_TOOL_NAMES.has(request.params.name)) {
    if ((voiceSessionId && request.params.name !== 'mcp_list') || subagentLevel || !hostCapability || !hasApprovalAuthority) {
      throw new Error('MCP management is unavailable in this Cortex worker.');
    }
    return callMcpManagementTool(request.params.name, request.params.arguments ?? {}, {
      request: hostRequest, capability: hostCapability, turnId: approvalTurnId(), museSession: managementOnly,
    });
  }
  if (SESSION_DELEGATION_TOOL_NAMES.has(request.params.name)) {
    return callSessionDelegationTool(request.params.name, request.params.arguments ?? {}, {
      request: hostRequest, capability: hostCapability, turnId: approvalTurnId(),
    });
  }
  const args = asObject(request.params.arguments);
  switch (request.params.name) {
    case 'capability_snapshot':
      if (process.env.CORTEX_MCP_TEST_CRASH_GENERATION_ONE === '1' && workerGeneration === 1) process.exit(86);
      {
        const snapshot = await capabilitySnapshot();
        return { ...jsonResult(snapshot), structuredContent: snapshot };
      }
    case 'session_handoff':
      return jsonResult(await hostRequest('/api/session/handoff', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Cortex-Capability': hostCapability, 'X-Cortex-Turn-Id': approvalTurnId() },
        body: JSON.stringify({
          targetProvider: requiredString(args.targetProvider, 'targetProvider'),
          ...(args.mode === undefined ? {} : { mode: args.mode }),
          ...(args.prompt === undefined ? {} : { prompt: boundedString(args.prompt, 4000, 'prompt') }),
          ...(args.autoStart === undefined ? {} : { autoStart: args.autoStart }),
        }),
      }, 600_000));
    case 'session_usage': {
      const scope = args.scope === undefined ? 'both' : requiredString(args.scope, 'scope');
      if (!['session', 'last-message', 'both'].includes(scope)) throw new Error('Invalid usage scope.');
      const value = await hostRequest(`/api/session/usage-self?scope=${encodeURIComponent(scope)}`, {
        headers: { 'X-Cortex-Capability': hostCapability, 'X-Cortex-Turn-Id': approvalTurnId() },
      });
      return { ...jsonResult(value), structuredContent: value };
    }
    case 'browser_status':
      return jsonResult(await browserGet(false));
    case 'browser_read':
      return browserRead(args);
    case 'browser_navigate':
      return compactJsonResult(await browserPost(browserNavigationPayload(args)));
    case 'browser_act':
      return args.action === 'batch' ? browserActBatch(args) : compactJsonResult(await browserPost(browserActionPayload(args)));
    case 'browser_context':
      return jsonResult(await browserPost(browserContextPayload(args)));
    case 'browser_command':
      return jsonResult(await browserPost(browserCommandPayload(args)));
    case 'browser_devtools_read':
      return jsonResult(await browserPost(browserDevtoolsPayload(args, 'devtools-read')));
    case 'browser_devtools_evaluate':
      return jsonResult(await browserPost(browserDevtoolsPayload(args, 'devtools-evaluate')));
    case 'browser_devtools_emulate':
      return jsonResult(await browserPost(browserDevtoolsPayload(args, 'devtools-emulate')));
    case 'browser_devtools_profile':
      return jsonResult(await browserPost(browserDevtoolsPayload(args, 'devtools-profile', { profileAction: requiredString(args.action, 'action') })));
    case 'browser_upload_file':
      return jsonResult(await browserPost(browserUploadPayload(args)));
    case 'browser_inject':
      return jsonResult(await browserPost(browserInjectPayload(args)));
    case 'browser_devtools_form':
      return jsonResult(await browserPost(browserDevtoolsPayload(args, requiredString(args.action, 'action'))));
    case 'voice_audio':
      return voiceAudio(args);
    case 'local_llm_plan_install':
      return jsonResult(await localLlmRequest({
        action: 'plan',
        model: requiredString(args.model, 'model'),
        ...(stringValue(args.runtime) ? { runtime: stringValue(args.runtime) } : {}),
        ...(stringValue(args.quantization) ? { quantization: stringValue(args.quantization) } : {}),
        ...(typeof args.activate === 'boolean' ? { activate: args.activate } : {}),
        ...(stringValue(args.sourceUrl) ? { sourceUrl: stringValue(args.sourceUrl) } : {}),
      }));
    case 'local_llm_confirm_install':
      return jsonResult(await localLlmRequest({
        action: 'confirm',
        planId: requiredString(args.planId, 'planId'),
        confirmed: args.confirmed === true,
      }));
    case 'local_llm_install_status':
      return jsonResult(await localLlmRequest({ action: 'status', jobId: requiredString(args.jobId, 'jobId') }));
    case 'local_llm_cancel_install':
      return jsonResult(await localLlmRequest({ action: 'cancel', jobId: requiredString(args.jobId, 'jobId') }));
    default:
      throw new Error(`Unknown tool: ${request.params.name}`);
  }
}

server.setRequestHandler(CallToolRequestSchema, async (request) => {
  if (!codexLease) return handleToolCall(request);
  // A Codex session process serves many turns: name this call's turn from its `_meta`.
  const { turnId } = await resolveCodexLease(origin, codexLease, request.params._meta);
  return turnContext.run(turnId, () => handleToolCall(request));
});

await server.connect(new StdioServerTransport());

async function browserRead(args) {
  const kind = enumValue(args.kind, ['page_text', 'elements', 'screenshot', 'context', 'network', 'console', 'diagnostics'], 'kind');
  if (kind === 'screenshot') {
    const snapshot = await browserGet(true);
    const image = dataUrlImage(snapshot?.screenshot);
    if (!image) return errorResult('The Cortex Internal Browser did not return screenshot pixels. Navigate to a page and try again.');
    const metadata = { ...snapshot };
    delete metadata.screenshot;
    return {
      content: [
        { type: 'text', text: boundedJson(metadata) },
        { type: 'image', data: image.data, mimeType: image.mimeType },
      ],
    };
  }
  if (kind === 'page_text') {
    const maxChars = optionalInteger(args.maxChars, 1_000, 24_000) ?? 24_000;
    return jsonResult(await browserPost({ action: 'page-text', maxChars, ...(stringValue(args.pageId) ? { pageId: stringValue(args.pageId) } : {}) }));
  }
  if (kind === 'elements') {
    const limit = args.limit === undefined ? undefined : boundedInteger(args.limit, 1, 100, 'limit');
    return jsonResult(await browserPost({
      action: 'query-elements',
      ...(stringValue(args.selector) ? { selector: boundedString(args.selector, 512, 'selector') } : {}),
      ...(stringValue(args.text) ? { text: boundedString(args.text, 200, 'text') } : {}),
      ...(stringValue(args.role) ? { role: boundedString(args.role, 80, 'role') } : {}),
      ...(limit !== undefined ? { limit } : {}),
      ...(stringValue(args.pageId) ? { pageId: stringValue(args.pageId) } : {}),
    }));
  }
  if (kind === 'context') return jsonResult(await browserPost({ action: 'context-summary' }));
  const action = `${kind}-summary`;
  return jsonResult(await browserPost({
    action,
    ...(optionalInteger(args.limit, 1, 200) ? { limit: optionalInteger(args.limit, 1, 200) } : {}),
    ...(stringValue(args.pageId) ? { pageId: stringValue(args.pageId) } : {}),
    ...(stringValue(args.urlContains) ? { urlContains: stringValue(args.urlContains) } : {}),
    ...(stringValue(args.resourceType) ? { resourceType: stringValue(args.resourceType) } : {}),
    ...(stringValue(args.method) ? { method: stringValue(args.method) } : {}),
    ...(optionalInteger(args.status, 100, 599) ? { status: optionalInteger(args.status, 100, 599) } : {}),
    ...(stringValue(args.type) ? { type: stringValue(args.type) } : {}),
    ...(stringValue(args.level) ? { level: stringValue(args.level) } : {}),
  }));
}

function browserNavigationPayload(args) {
  const action = enumValue(args.action, ['navigate', 'new_page', 'activate_page', 'close_page', 'back', 'forward', 'reload', 'focus', 'auth_fallback', 'stop', 'set_viewport'], 'action');
  if (action === 'navigate') return {
    action: 'navigate',
    url: requiredString(args.url, 'url'),
    ...(args.settle !== undefined ? { settle: browserWaitPayload(asObject(args.settle)) } : {}),
  };
  if (action === 'new_page') return { action: 'new-page', ...(stringValue(args.url) ? { url: stringValue(args.url) } : {}) };
  if (action === 'activate_page' || action === 'close_page') {
    return { action: action.replace('_', '-'), id: requiredString(args.pageId, 'pageId') };
  }
  if (action === 'auth_fallback') return { action: 'auth-fallback' };
  if (action === 'set_viewport') return {
    action: 'set-viewport',
    ...(args.reset === true ? { reset: true } : { width: boundedInteger(args.width, 320, 3840, 'width') }),
    ...(stringValue(args.pageId) ? { pageId: stringValue(args.pageId) } : {}),
  };
  return { action };
}

function browserActionPayload(args) {
  const action = enumValue(args.action, ['inspect', 'click', 'type', 'press', 'scroll', 'hover', 'select_option', 'drag', 'wait_for'], 'action');
  const pageId = stringValue(args.pageId);
  if (action === 'wait_for') {
    return { action: 'wait-for', ...browserWaitPayload(args), ...(pageId ? { pageId } : {}) };
  }
  if (action === 'drag') {
    return {
      action: 'drag',
      from: browserTargetPayload(asObject(args.from), { required: true }),
      to: browserTargetPayload(asObject(args.to), { required: true }),
      ...(args.steps !== undefined ? { steps: boundedInteger(args.steps, 1, 40, 'steps') } : {}),
      ...(pageId ? { pageId } : {}),
    };
  }
  const target = browserTargetPayload(args, { required: ['inspect', 'click', 'hover', 'select_option'].includes(action) });
  if (action === 'inspect' || action === 'click' || action === 'hover') {
    return {
      action,
      ...target,
      ...((action === 'inspect' || action === 'click') && typeof args.addToContext === 'boolean' ? { addToContext: args.addToContext } : {}),
      ...(action === 'click' && args.settle !== undefined ? { settle: browserWaitPayload(asObject(args.settle)) } : {}),
      ...(pageId ? { pageId } : {}),
    };
  }
  if (action === 'select_option') {
    const selection = browserOptionPayload(args);
    return { action: 'select-option', ...target, ...selection, ...(pageId ? { pageId } : {}) };
  }
  const focusedTarget = target.x !== undefined ? { focus: { x: target.x, y: target.y } } : target;
  if (action === 'type') {
    return {
      action,
      text: boundedString(args.text, 2000, 'text'),
      ...focusedTarget,
      ...(pageId ? { pageId } : {}),
    };
  }
  if (action === 'press') {
    return {
      action,
      key: requiredString(args.key, 'key'),
      ...focusedTarget,
      ...(pageId ? { pageId } : {}),
    };
  }
  return {
    action,
    deltaX: optionalFinite(args.deltaX) ?? 0,
    deltaY: requiredFinite(args.deltaY, 'deltaY'),
    ...focusedTarget,
    ...(pageId ? { pageId } : {}),
  };
}

function browserContextPayload(args) {
  const action = enumValue(args.action, ['read', 'clear', 'remove'], 'action');
  if (action === 'read') return { action: 'context-summary' };
  if (action === 'clear') return { action: 'clear-context' };
  return { action: 'remove-context', id: requiredString(args.id, 'id') };
}

function browserCommandPayload(args) {
  const action = enumValue(args.action, browserActions, 'action');
  const payload = asObject(args.payload);
  return { ...payload, action };
}

function browserDevtoolsPayload(args, action, extra = {}) {
  if (!browserDevtoolsEnabled || !approvalTurnId()) {
    throw new Error('Cortex Browser DevTools are unavailable for this session.');
  }
  const payload = { ...args };
  delete payload.action;
  return browserTurnPayload({ ...payload, ...extra, action });
}

function browserInjectPayload(args) {
  if (!browserInjectEnabled) throw new Error('Cortex Browser script injection is unavailable for this session.');
  const action = enumValue(args.action, ['run', 'register', 'register_css', 'list', 'remove'], 'action');
  if (args.world !== undefined) enumValue(args.world, ['isolated', 'main'], 'world');
  if (args.runAt !== undefined) enumValue(args.runAt, ['document-end', 'document-start'], 'runAt');
  if (args.ttlMinutes !== undefined) boundedInteger(args.ttlMinutes, 1, 1440, 'ttlMinutes');
  const pick = (keys) => Object.fromEntries(keys.filter((key) => args[key] !== undefined).map((key) => [key, args[key]]));
  if (action === 'run') {
    return browserTurnPayload({ action: 'inject-run', source: boundedString(args.source, 32768, 'source'), ...pick(['world', 'pageId']) });
  }
  if (action === 'register') {
    return browserTurnPayload({
      action: 'inject-register',
      source: boundedString(args.source, 32768, 'source'),
      urlPattern: boundedString(args.urlPattern, 512, 'urlPattern'),
      ...pick(['world', 'runAt', 'ttlMinutes', 'bridge']),
    });
  }
  if (action === 'register_css') {
    return browserTurnPayload({
      action: 'inject-register-css',
      css: boundedString(args.css, 65536, 'css'),
      urlPattern: boundedString(args.urlPattern, 512, 'urlPattern'),
      ...pick(['ttlMinutes']),
    });
  }
  if (action === 'list') return browserTurnPayload({ action: 'inject-list' });
  return browserTurnPayload({ action: 'inject-remove', ...pick(['injectionId', 'all']) });
}

function browserUploadPayload(args) {
  if (!browserUploadEnabled) throw new Error('Browser file upload is unavailable for this session.');
  const files = Array.isArray(args.files) ? args.files.map((file) => requiredString(file, 'files[]')) : [];
  const target = {};
  for (const key of ['ref', 'selector', 'matchIndex', 'x', 'y']) {
    if (args[key] !== undefined) target[key] = args[key];
  }
  return browserTurnPayload({
    action: 'upload-file',
    ...target,
    files,
    ...(stringValue(args.pageId) ? { pageId: stringValue(args.pageId) } : {}),
  });
}

function browserTurnPayload(payload) {
  return {
    ...payload,
    __cortexDevtoolsTurnId: approvalTurnId(),
    ...(browserDevtoolsWorkspaceRoot ? { __cortexDevtoolsWorkspaceRoot: browserDevtoolsWorkspaceRoot } : {}),
  };
}

async function voiceAudio(args) {
  if (!voiceSessionId) throw new Error('voice_audio is unavailable outside an active realtime voice executor.');
  const action = enumValue(args.action, ['mute_microphone', 'deafen_output', 'undeafen_output'], 'action');
  const result = await request('/api/voice/realtime/audio-control', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ sessionId: voiceSessionId, action }),
  });
  return jsonResult(result);
}

async function browserGet(screenshot) {
  return request(`/api/internal-browser?screenshot=${screenshot ? '1' : '0'}`);
}

async function browserPost(body) {
  const approvalGated = APPROVAL_GATED_ACTIONS.has(body?.action)
    || (body?.action === 'devtools-profile' && body?.profileAction !== 'metrics');
  return request('/api/internal-browser', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  }, approvalGated ? APPROVAL_FETCH_TIMEOUT_MS : FETCH_TIMEOUT_MS, approvalGated ? APPROVAL_TIMEOUT_MESSAGE : undefined);
}

async function localLlmRequest(body) {
  if (!localLlmEnabled || !hostCapability || !capabilitySessionId) {
    throw new Error('Local LLM agent capability is unavailable in this session.');
  }
  return request('/api/local-llm/agent', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-Cortex-Capability': hostCapability,
      'X-Cortex-Capability-Session': capabilitySessionId,
    },
    body: JSON.stringify(body),
  });
}

async function request(path, init, timeoutMs = FETCH_TIMEOUT_MS, timeoutMessage = 'The Cortex host request timed out.') {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const headers = new Headers(init?.headers || {});
    if (browserCapability) headers.set('X-Cortex-Browser-Capability', browserCapability);
    const response = await fetch(`${origin}${path}`, { ...init, headers, signal: controller.signal });
    const text = await response.text();
    let data;
    try { data = text ? JSON.parse(text) : {}; } catch { data = { error: text || `HTTP ${response.status}` }; }
    if (!response.ok) {
      const context = data?.diagnosticContext?.version === 2
        ? `\nCortex action evidence (metadata only; do not replay a timed-out mutation): ${JSON.stringify(data.diagnosticContext)}` : '';
      const hostError = new Error((typeof data?.error === 'string' ? data.error : typeof data?.message === 'string' ? data.message : `Cortex returned HTTP ${response.status}.`) + context);
      hostError.cortexResponse = data;
      hostError.status = response.status;
      throw hostError;
    }
    return data;
  } catch (error) {
    if (error?.name === 'AbortError') throw new Error(timeoutMessage);
    throw error;
  } finally {
    clearTimeout(timer);
  }
}

function parseBrowserActions(value) {
  try {
    const parsed = JSON.parse(value);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter((entry) => typeof entry === 'string' && /^[a-z0-9-]{1,80}$/.test(entry));
  } catch {
    return [];
  }
}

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

function normalizeSessionId(value) {
  const trimmed = String(value || '').trim();
  return /^[a-zA-Z0-9._:-]{1,512}$/.test(trimmed) ? trimmed : '';
}

function asObject(value) {
  return value && typeof value === 'object' && !Array.isArray(value) ? value : {};
}

function stringValue(value) {
  return typeof value === 'string' && value.trim() ? value.trim() : '';
}

function requiredString(value, name) {
  const parsed = stringValue(value);
  if (!parsed) throw new Error(`${name} is required.`);
  return parsed;
}

function enumValue(value, allowed, name) {
  if (typeof value !== 'string' || !allowed.includes(value)) throw new Error(`${name} must be one of: ${allowed.join(', ')}.`);
  return value;
}

function optionalFinite(value) {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : null;
}

function requiredFinite(value, name) {
  const parsed = optionalFinite(value);
  if (parsed === null) throw new Error(`${name} is required and must be finite.`);
  return parsed;
}

function optionalInteger(value, min, max) {
  const parsed = Number(value);
  return Number.isInteger(parsed) && parsed >= min && parsed <= max ? parsed : null;
}

function boundedInteger(value, min, max, name) {
  const parsed = optionalInteger(value, min, max);
  if (parsed === null) throw new Error(`${name} must be an integer between ${min} and ${max}.`);
  return parsed;
}

function boundedString(value, maxLength, name) {
  const parsed = requiredString(value, name);
  if (parsed.length > maxLength) throw new Error(`${name} must be at most ${maxLength} characters.`);
  return parsed;
}

function browserTargetPayload(args, { required = false } = {}) {
  const coordinatePresent = args.x !== undefined || args.y !== undefined;
  const refPresent = args.ref !== undefined;
  const selectorPresent = args.selector !== undefined;
  const modeCount = Number(coordinatePresent) + Number(refPresent) + Number(selectorPresent);
  if (modeCount > 1) throw new Error('Provide exactly one target mode: coordinates, ref, or selector.');
  if (modeCount === 0) {
    if (args.matchIndex !== undefined) throw new Error('matchIndex requires a selector target.');
    if (required) throw new Error('A coordinate, ref, or selector target is required.');
    return {};
  }
  if (coordinatePresent) {
    if (args.matchIndex !== undefined) throw new Error('matchIndex requires a selector target.');
    return { x: requiredFinite(args.x, 'x'), y: requiredFinite(args.y, 'y') };
  }
  if (refPresent) {
    if (args.matchIndex !== undefined) throw new Error('matchIndex requires a selector target.');
    const ref = requiredString(args.ref, 'ref');
    if (!/^e[1-9]\d*-\d+$/.test(ref)) throw new Error('ref must match e<epoch>-<index>.');
    return { ref };
  }
  return {
    selector: boundedString(args.selector, 512, 'selector'),
    ...(args.matchIndex !== undefined ? { matchIndex: boundedInteger(args.matchIndex, 0, 10000, 'matchIndex') } : {}),
  };
}

function browserOptionPayload(args) {
  const modes = ['value', 'label', 'index'].filter((key) => args[key] !== undefined);
  if (modes.length !== 1) throw new Error('select_option requires exactly one of value, label, or index.');
  const kind = modes[0];
  if (kind === 'index') return { index: boundedInteger(args.index, 0, Number.MAX_SAFE_INTEGER, 'index') };
  if (typeof args[kind] !== 'string') throw new Error(`${kind} must be a string.`);
  return { [kind]: args[kind] };
}

function browserWaitPayload(args) {
  const conditions = ['selector', 'text', 'urlContains', 'state'].filter((key) => stringValue(args[key]));
  if (conditions.length !== 1) throw new Error('Waits require exactly one of selector, text, urlContains, or state.');
  const kind = conditions[0];
  let condition;
  if (kind === 'selector') condition = boundedString(args.selector, 512, 'selector');
  else if (kind === 'text') condition = boundedString(args.text, 200, 'text');
  else if (kind === 'urlContains') condition = boundedString(args.urlContains, 2000, 'urlContains');
  else condition = enumValue(args.state, ['load', 'network-idle'], 'state');
  if (args.absent === true && !['selector', 'text'].includes(kind)) {
    throw new Error('absent is supported only with selector or text waits.');
  }
  return {
    [kind]: condition,
    ...(args.absent === true ? { absent: true } : {}),
    ...(args.timeoutMs !== undefined ? { timeoutMs: boundedInteger(args.timeoutMs, 0, 10000, 'timeoutMs') } : {}),
  };
}

function dataUrlImage(value) {
  if (typeof value !== 'string') return null;
  const match = /^data:(image\/[a-zA-Z0-9.+-]+);base64,([a-zA-Z0-9+/=\r\n]+)$/.exec(value);
  return match ? { mimeType: match[1], data: match[2].replace(/\s+/g, '') } : null;
}

function boundedJson(value) {
  const json = JSON.stringify(value, null, 2);
  return json.length <= MAX_TEXT_CHARS ? json : `${json.slice(0, MAX_TEXT_CHARS)}\n… [truncated]`;
}

// Snapshot fields that are constant noise for an action result. The model gets
// what it needs to continue (url/title/pages/selection/diagnostics counts);
// bulky or idle sub-state is dropped, and the JSON is minified.
const SNAPSHOT_DROP = ['engine', 'version', 'savedActionRecordings', 'whopPurchaseRestore', 'federatedPopupLifecycle', 'passkeys'];
function compactSnapshot(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value) || typeof value.running !== 'boolean') return value;
  const out = { ...value };
  for (const key of SNAPSHOT_DROP) delete out[key];
  if (Array.isArray(out.contextItems) && out.contextItems.length === 0) delete out.contextItems;
  if (Array.isArray(out.selected) && out.selected.length === 0) delete out.selected;
  if (Array.isArray(out.popups) && out.popups.length === 0) delete out.popups;
  if (out.recording && out.recording.active === false) delete out.recording;
  if (out.diagnostics && !out.diagnostics.networkEvents && !out.diagnostics.consoleEvents) delete out.diagnostics;
  return out;
}

function compactJsonResult(value) {
  const json = JSON.stringify(compactSnapshot(value));
  return { content: [{ type: 'text', text: json.length <= MAX_TEXT_CHARS ? json : `${json.slice(0, MAX_TEXT_CHARS)}\n… [truncated]` }] };
}

// Several browser_act steps in one MCP call. Each step is its own host POST, so
// authority, approvals and diagnostics are unchanged; only the model round trip
// between steps disappears. Intermediate snapshots are summarised, the last is
// returned in full (compacted).
async function browserActBatch(args) {
  const steps = Array.isArray(args.actions) ? args.actions : [];
  if (steps.length === 0 || steps.length > 12) throw new Error('batch needs 1-12 actions');
  const summary = [];
  let last = null;
  for (let i = 0; i < steps.length; i += 1) {
    const step = asObject(steps[i]);
    if (step.action === 'batch') throw new Error('batch cannot be nested');
    try {
      last = await browserPost(browserActionPayload(step));
      const entry = { i: i + 1, action: step.action, ok: true };
      if (typeof last?.matched === 'boolean') {
        entry.matched = last.matched;
        entry.waitedMs = last.waitedMs;
      }
      summary.push(entry);
      if (step.action === 'wait_for' && last?.matched === false && step.absent !== true) {
        const text = JSON.stringify({ completed: i + 1, total: steps.length, stoppedAt: i + 1, reason: 'wait_for timed out', steps: summary, last: compactSnapshot(last) });
        return { content: [{ type: 'text', text }], isError: true };
      }
    } catch (error) {
      summary.push({ i: i + 1, action: step.action, ok: false, error: error instanceof Error ? error.message : String(error) });
      const text = JSON.stringify({ completed: i, total: steps.length, stoppedAt: i + 1, steps: summary });
      return { content: [{ type: 'text', text }], isError: true };
    }
  }
  const text = JSON.stringify({ completed: steps.length, total: steps.length, steps: summary, last: compactSnapshot(last) });
  return { content: [{ type: 'text', text: text.length <= MAX_TEXT_CHARS ? text : `${text.slice(0, MAX_TEXT_CHARS)}\n… [truncated]` }] };
}

function jsonResult(value) {
  return { content: [{ type: 'text', text: boundedJson(value) }] };
}

function errorResult(text) {
  return { content: [{ type: 'text', text }], isError: true };
}
