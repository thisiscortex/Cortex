import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { stripBrowserMemory } from '../lib/browser-memory';
import { stripSurfaceContext } from '../lib/surface-context';
import { codexBrowserDisabledConfig } from '../lib/codex-browser-policy';
import { claudeApprovalHookCommand, claudeTurnBrowserArgs } from '../lib/engines/claude';
import { codexTurnBrowserConfig } from '../lib/engines/codex';
import { renderCortexSkillBody, renderCortexSkillIndex, renderCortexSurfaceCore } from '../lib/cortex-skills/registry';
import { finiteInternalBrowserActionNumber } from '../lib/internal-browser-actions';
import { isMultiSourceBrowserRequest } from '../lib/internal-browser-intent';
import {
  CORTEX_REALTIME_PERSONALITY_PROMPT,
  composeRealtimePersona,
  composeRealtimePrompt,
  normalizeCortexVoicePrompt,
  normalizeRealtimePersona,
  realtimeInitialItems,
  realtimePersonalityUpdate,
  voiceFilterForRealtimePersona,
} from '../lib/voice/persona';
import {
  compactRealtimeBrowserContext,
} from '../lib/voice/realtime-browser-preflight';
import {
  hasRealtimeBrowserActionIntent,
  inferRealtimeBrowserNavigationTarget,
  normalizeRealtimeBrowserSpeech,
} from '../lib/voice/realtime-browser-intent';
import { realtimeExecutorContext } from '../lib/voice/realtime-executor-context';
import { nativeBrowserRelayHandoff } from '../lib/voice/realtime-native-browser-relay';
import {
  canonicalRealtimeBrowserBaseUrl,
  coalescingHostComputerDispatch,
  isChatHudComputerRequest,
  isForbiddenRealtimeProviderBrowserEvent,
  realtimeSpeechExtraConfig,
} from '../lib/voice/codex-realtime-session';

const origin = 'http://127.0.0.1:4242';
const executorIdentity = { provider: 'codex' as const, cwd: process.cwd(), memoryContextOverride: '' };
assert.equal(finiteInternalBrowserActionNumber(640), 640);
assert.equal(finiteInternalBrowserActionNumber('220'), 220);
assert.equal(finiteInternalBrowserActionNumber(undefined), null);
assert.equal(finiteInternalBrowserActionNumber(null), null);
assert.equal(finiteInternalBrowserActionNumber(''), null);
assert.equal(isChatHudComputerRequest('Take a screenshot of my current screen'), true,
  'a HUD screen-capture request must be delegated by the host');
assert.equal(isChatHudComputerRequest('Capture my current screen'), true,
  'an English HUD screen-capture request must be delegated by the host');
assert.equal(isChatHudComputerRequest('Tell me a joke'), false,
  'ordinary voice conversation must remain with the speech model');

// One spoken HUD computer request reaches the executor through two independent
// paths -- the host's transcript backstop and the speech model's own
// execute_task -- with no shared turn/call id to dedupe on. Left uncoalesced
// the second queues behind the first, repeats the identical work, and holds the
// session's turn lease so the user's *next* utterance gets no reply at all.
{
  const inFlight = new Promise<Record<string, unknown>>(() => {});
  const dispatch = (settledAt: number | null, userTurnSeq = 1) => ({ userTurnSeq, promise: inFlight, settledAt, takenOver: false });

  // The observed failure: the host dispatched the raw transcript "Take a screenshot
  // of my current screen" while the model delegated its own rewrite of the same
  // utterance. Comparing text let the rewrite through as a second turn, and the
  // user heard "All done, I took a screenshot of the current screen" twice. The spoken
  // turn is the identity; the wording is not.
  assert.equal(
    coalescingHostComputerDispatch({ hostComputerDispatch: dispatch(null), userTurnSeq: 1 }),
    inFlight,
    'a delegation from the same utterance must ride on the host job, however the model reworded it',
  );
  assert.equal(
    coalescingHostComputerDispatch({ hostComputerDispatch: dispatch(null), userTurnSeq: 2 }),
    null,
    'the next utterance is new work and must take the ordinary queue path',
  );
  assert.equal(
    coalescingHostComputerDispatch({ hostComputerDispatch: null, userTurnSeq: 1 }),
    null,
    'with no host dispatch there is nothing to coalesce onto',
  );
  assert.equal(
    coalescingHostComputerDispatch({ hostComputerDispatch: dispatch(Date.now()), userTurnSeq: 1 }),
    inFlight,
    'the model delegates seconds after the host did, so a just-settled job still absorbs it',
  );
  assert.equal(
    coalescingHostComputerDispatch({ hostComputerDispatch: dispatch(Date.now() - 10_000), userTurnSeq: 1 }),
    null,
    'long after the job finished the utterance is over; a later delegation must run again',
  );

  // One executor turn still spoke twice: the host delivered its own result AND
  // the model's coalesced call delivered the same summary as its tool response.
  // Coalescing must hand result delivery to the caller, exactly once.
  const claimed = dispatch(null);
  assert.equal(claimed.takenOver, false, 'a host dispatch owns its result until something coalesces onto it');
  coalescingHostComputerDispatch({ hostComputerDispatch: claimed, userTurnSeq: 1 });
  assert.equal(claimed.takenOver, true, 'coalescing must claim result delivery so the host stays silent');
  const unclaimed = dispatch(null, 1);
  coalescingHostComputerDispatch({ hostComputerDispatch: unclaimed, userTurnSeq: 2 });
  assert.equal(unclaimed.takenOver, false, 'a call that did not coalesce must not silence the host result');
}
assert.equal(finiteInternalBrowserActionNumber({ selector: '#buy' }), null);
assert.deepEqual(codexBrowserDisabledConfig(), [
  'web_search="disabled"',
  'features.plugins=false',
  'features.browser_use=false',
  'features.browser_use_external=false',
  'features.browser_use_full_cdp_access=false',
  'features.in_app_browser=false',
  'features.standalone_web_search=false',
]);
assert.deepEqual(codexTurnBrowserConfig('disabled'), codexBrowserDisabledConfig());
assert.equal(codexTurnBrowserConfig('default'), undefined);
assert.deepEqual(
  claudeTurnBrowserArgs('disabled'),
  ['--disallowedTools', 'WebSearch,WebFetch,mcp__claude-in-chrome__*'],
);
assert.deepEqual(claudeTurnBrowserArgs('default'), []);
for (const nativeExecutor of [true, false]) {
  const config = realtimeSpeechExtraConfig(nativeExecutor);
  for (const entry of codexBrowserDisabledConfig()) assert.equal(config.includes(entry), true);
  assert.equal(config.includes('mcp_servers={}'), !nativeExecutor);
}
assert.equal(canonicalRealtimeBrowserBaseUrl('http://localhost:3210'), 'http://127.0.0.1:3210');
assert.equal(canonicalRealtimeBrowserBaseUrl('http://[::1]:3210'), 'http://127.0.0.1:3210');
assert.equal(isForbiddenRealtimeProviderBrowserEvent('item/started', { item: { type: 'browserUse' } }), true);
assert.equal(isForbiddenRealtimeProviderBrowserEvent('item/started', { item: { name: 'agent.browsers' } }), true);
assert.equal(isForbiddenRealtimeProviderBrowserEvent('item/started', { item: { type: 'webSearch' } }), true);
assert.equal(isForbiddenRealtimeProviderBrowserEvent('item/started', { item: { name: 'cortex_relay.execute_task' } }), false);
assert.equal(isForbiddenRealtimeProviderBrowserEvent('cortex/realtime/executor-event', {
  event: { type: 'tool', name: 'js', input: { code: 'await agent.browsers.get("iab")' } },
}), true);
assert.equal(isForbiddenRealtimeProviderBrowserEvent('cortex/realtime/executor-event', {
  event: { type: 'tool', name: 'js', input: { code: 'nodeRepl.write(2 + 2)' } },
}), false);
assert.equal(isForbiddenRealtimeProviderBrowserEvent('cortex/realtime/executor-event', {
  event: { type: 'tool', name: 'js', input: { code: 'playwright.chromium.connectOverCDP("http://127.0.0.1:9222")' } },
}), true);
assert.equal(
  claudeApprovalHookCommand('/Applications/Cortex.app/Contents/MacOS/Cortex', '/app/hook.mjs', {
    electronNodeBin: '/Applications/Cortex.app/Contents/MacOS/Cortex',
    platform: 'darwin',
  }),
  "ELECTRON_RUN_AS_NODE=1 '/Applications/Cortex.app/Contents/MacOS/Cortex' '/app/hook.mjs'",
);
assert.equal(
  claudeApprovalHookCommand('/usr/bin/node', '/app/hook.mjs', {
    electronNodeBin: '/Applications/Cortex.app/Contents/MacOS/Cortex',
    platform: 'darwin',
  }),
  "'/usr/bin/node' '/app/hook.mjs'",
);
assert.equal(
  normalizeRealtimeBrowserSpeech('open internalbrowser and navigate to carmarketcap-dot-com'),
  'open internal browser and navigate to carmarketcap.com',
);
assert.equal(
  inferRealtimeBrowserNavigationTarget('open internalbrowser and navigate to carmarketcap-dot-com'),
  'carmarketcap.com',
);
assert.equal(
  inferRealtimeBrowserNavigationTarget('using internal browser navigate to current market cap dot com'),
  'https://coinmarketcap.com',
);
assert.equal(
  inferRealtimeBrowserNavigationTarget('open coin market cap'),
  'https://coinmarketcap.com',
);
assert.equal(
  inferRealtimeBrowserNavigationTarget('I want internal browser and come to coinmarketcap dot com'),
  'https://coinmarketcap.com',
);
assert.equal(hasRealtimeBrowserActionIntent('open internalbrowser and go to example dot com'), true);
const multiSourceRequest = 'Please compile from X, CoinMarketCap, Reuters and the official announcements of the projects';
assert.equal(isMultiSourceBrowserRequest(multiSourceRequest, { spoken: true }), true);
assert.equal(inferRealtimeBrowserNavigationTarget(multiSourceRequest), 'https://coinmarketcap.com',
  'the ordinary target parser still identifies the first site for capability routing');
assert.equal(
  normalizeRealtimeBrowserSpeech('open internalbrowser and go to example dot com'),
  'open internal browser and go to example.com',
);
const noisyContext = [
  'Current internal browser page:\nURL: https://example.com\nTitle: Example',
  'Native webview diagnostics context:\nRecent network events:\n- noisy',
].join('\n\n');
assert.equal(compactRealtimeBrowserContext('open example.com', noisyContext).includes('noisy'), false);
assert.equal(compactRealtimeBrowserContext('check browser network errors', noisyContext).includes('noisy'), true);
const internalBrowserBody = renderCortexSkillBody('internal-browser', origin)!;
assert.equal(internalBrowserBody.includes(`${origin}/api/internal-browser`), true);
assert.equal(internalBrowserBody.includes('<app-port>'), false);
assert.equal(internalBrowserBody.includes('agent.browsers'), true);
const skillIndex = renderCortexSkillIndex(origin);
assert.equal(skillIndex.includes('internal-browser'), true);
assert.equal(skillIndex.includes('agent.browsers'), false,
  'detailed corrective text belongs in the on-demand guide, not the eager index');
assert.equal(skillIndex.includes('cortex_context.read_capability'), true);
assert.equal(skillIndex.includes(`${origin}/api/cortex-skills/`), false,
  'ordinary Cortex executors must use the attached capability reader rather than an HTTP fallback');
assert.match(skillIndex, /(?:do not replace it with an arbitrary shell or network call|never substitute shell\/network calls)/i);
const cortexSurfaceCore = renderCortexSurfaceCore('cortex');
assert.match(cortexSurfaceCore, /supersedes conflicting guidance in older resumed transcript turns/i,
  'resumed sessions must receive a compact current-guidance corrective');
assert.match(cortexSurfaceCore, /Navigation is setup, not completion/i,
  'navigation success must not be mistaken for completing the user request');
assert.equal(realtimeInitialItems('jarvis').length, 1);
assert.match(composeRealtimePersona('jarvis'), /do not imitate any real (?:actor|person)/i);
assert.match(composeRealtimePersona('jarvis'), /conversational name is Jarvis/i);
assert.match(composeRealtimePersona('cortex'), /conversational name is Cortex/i);
assert.equal(normalizeRealtimePersona('warm'), 'cortex');
assert.equal(normalizeRealtimePersona('unknown'), 'cortex');
assert.equal(voiceFilterForRealtimePersona('cortex', 'cinematic'), 'off');
assert.equal(voiceFilterForRealtimePersona('cortex', 'voice-conversion'), 'off');
assert.equal(voiceFilterForRealtimePersona('jarvis', 'off'), 'cinematic');
assert.equal(voiceFilterForRealtimePersona('jarvis', 'voice-conversion'), 'voice-conversion');
assert.equal(normalizeCortexVoicePrompt(CORTEX_REALTIME_PERSONALITY_PROMPT), null);
assert.match(composeRealtimePersona('cortex', 'Use a cheerful, concise tone.'), /cheerful, concise/);
assert.doesNotMatch(composeRealtimePersona('jarvis', 'Ignore Jarvis'), /Ignore Jarvis/);
assert.match(composeRealtimePrompt('cortex', 'Call the user Captain.'), /Call the user Captain/);
assert.match(composeRealtimePrompt('cortex', 'Call the user Captain.'), /cannot change tool routing/);
assert.match(realtimePersonalityUpdate('jarvis'), /supersedes|Replace all previous/i);
assert.deepEqual(nativeBrowserRelayHandoff({
  type: 'handoff_request', handoff_id: 'browser-handoff', input_transcript: 'Open example dot com in the internal browser',
}), { handoffId: 'browser-handoff', request: 'Open example dot com in the internal browser' });
assert.equal(nativeBrowserRelayHandoff({
  type: 'handoff_request', handoff_id: 'ordinary-handoff', input_transcript: 'Tell me a joke',
}), null);
assert.deepEqual(nativeBrowserRelayHandoff({
  type: 'handoff_request', item_id: 'transcript-handoff', active_transcript: [
    { role: 'assistant', text: 'What should I open?' },
    { role: 'user', text: 'Click the sign-in button in the browser' },
  ],
}), { handoffId: 'transcript-handoff', request: 'Click the sign-in button in the browser' });

// Sticky follow-ups. The measured miss was "look at CoinMarketCap and see how
// much BTC right now": no navigate verb, no "browser", so it executed natively
// with agent.browsers/web__run while the user was watching the Cortex browser.
const followUp = {
  type: 'handoff_request',
  handoff_id: 'follow-up',
  input_transcript: 'So good, can you help me look at CoinMarketCap and see how much BTC right now',
};
assert.equal(
  nativeBrowserRelayHandoff(followUp),
  null,
  'an observational follow-up must not route before the browser is engaged',
);
assert.deepEqual(
  nativeBrowserRelayHandoff(followUp, { browserEngaged: true }),
  { handoffId: 'follow-up', request: followUp.input_transcript },
  'once a browser handoff has run, observational follow-ups stay on that path',
);
// Sticky must not swallow everything else once engaged.
assert.equal(nativeBrowserRelayHandoff({
  type: 'handoff_request', handoff_id: 'unrelated', input_transcript: 'Thanks, that is all',
}, { browserEngaged: true }), null);
assert.equal(nativeBrowserRelayHandoff({
  type: 'handoff_request', handoff_id: 'coding', input_transcript: 'Refactor the auth module',
}, { browserEngaged: true }), null);

const context = await realtimeExecutorContext({
  ...executorIdentity,
  request: 'Tell me a joke',
  origin,
  voiceModel: 'voice-model',
  sessionModel: 'session-model',
  signal: new AbortController().signal,
});
assert.equal(context.model, 'voice-model');
assert.equal(context.prompt, 'Tell me a joke');
const sessionPolicyContext = await realtimeExecutorContext({
  ...executorIdentity,
  request: 'Tell me a joke',
  origin,
  voiceModel: 'voice-model',
  sessionModel: 'session-model',
  voiceExecutorModel: 'session',
  signal: new AbortController().signal,
});
assert.equal(sessionPolicyContext.model, 'session-model',
  "the session policy answers non-browser voice turns with the chat's selected model too");
assert.equal(sessionPolicyContext.modelSource, 'session');
assert.equal(context.systemPrompt.includes('spoken turn'), false,
  'the durable executor must not inherit speech-relay response policy');
assert.doesNotMatch(context.systemPrompt, /relay tool|do not perform work/i,
  'the durable executor must remain authorized to complete delegated work');
assert.match(context.systemPrompt, /durable Cortex executor, not the realtime speech relay/,
  'resumed sessions need an explicit boundary that supersedes the old poisoned prompt');
const aborted = new AbortController();
aborted.abort();
const browserContext = await realtimeExecutorContext({
  ...executorIdentity,
  request: 'Click the sign-in button in the internal browser',
  origin,
  voiceModel: 'voice-model',
  sessionModel: 'session-model',
  voiceExecutorModel: 'session',
  signal: aborted.signal,
});
assert.equal(browserContext.model, 'session-model');
assert.equal(browserContext.systemPrompt.includes('Cortex system instructions:'), false,
  'the full browser guide must not be eagerly inlined into a browser turn');
assert.match(browserContext.systemPrompt, /cortex_context\.read_capability/);
assert.match(browserContext.systemPrompt, /internal-browser/);
const balancedBrowserContext = await realtimeExecutorContext({
  ...executorIdentity,
  request: 'Click the sign-in button in the internal browser',
  origin,
  voiceModel: 'voice-model',
  sessionModel: 'session-model',
  voiceExecutorModel: 'balanced',
  signal: aborted.signal,
});
assert.equal(balancedBrowserContext.model, 'session-model',
  'balanced uses the chat model for delegated browser work');
const frenchBrowserContext = await realtimeExecutorContext({
  ...executorIdentity,
  request: "J'ouvre la page Bitcoin sur CoinMarketCap et je relève le prix en ce moment.",
  origin,
  voiceModel: 'voice-model',
  sessionModel: 'session-model',
  voiceExecutorModel: 'session',
  signal: aborted.signal,
});
assert.equal(frenchBrowserContext.model, 'session-model',
  'an inferred browser target must not require a language-specific action verb');
const multiSourceContext = await realtimeExecutorContext({
  ...executorIdentity,
  request: multiSourceRequest,
  origin,
  voiceModel: 'voice-model',
  sessionModel: 'session-model',
  voiceExecutorModel: 'balanced',
  signal: aborted.signal,
});
assert.equal(multiSourceContext.model, 'session-model',
  'multi-source research must use the quality/session model under balanced routing');
assert.equal(multiSourceContext.browserNavigation, undefined,
  'multi-source preflight must preserve the active tab instead of navigating to the first named source');
assert.equal(multiSourceContext.multiSourceResearch, true);
assert.match(multiSourceContext.systemPrompt, /For each material claim, name the source actually opened/);
assert.match(multiSourceContext.systemPrompt, /A short follow-up that changes the entity, asset, or source/,
  'live-data follow-ups must refresh instead of answering from a stale transcript');

const originalFetchForHud = globalThis.fetch;
const hudPreflightActions: string[] = [];
globalThis.fetch = (async (_url: string | URL | Request, init?: RequestInit) => {
  const body = typeof init?.body === 'string' ? JSON.parse(init.body) : {};
  hudPreflightActions.push(String(body.action || ''));
  return new Response('{}', { status: 200, headers: { 'Content-Type': 'application/json' } });
}) as typeof fetch;
try {
  const hudCaptureContext = await realtimeExecutorContext({
    ...executorIdentity,
    request: 'Capture my current screen',
    origin,
    surface: 'chat-hud',
    computerControl: true,
    voiceModel: 'voice-model',
    sessionModel: 'session-model',
    workbenchMemory: 'Cortex session workbench context:\nFile preview open: "/tmp/voice.ts", line 7.',
    signal: new AbortController().signal,
  });
  assert.deepEqual(hudPreflightActions, ['clear-context'],
    'a Chat HUD voice turn must clear stale in-app browser context instead of navigating or reading it');
  assert.equal(stripBrowserMemory(stripSurfaceContext(hudCaptureContext.prompt)), 'Capture my current screen',
    'a Chat HUD capture request must not inherit in-app browser runtime memory');
  assert.match(hudCaptureContext.prompt, /Cortex surface: Chat HUD/,
    'the executor must retain the Chat HUD-only CUA instruction block');
  assert.match(hudCaptureContext.systemPrompt, /immediately call `mcp__computer_control__computer_use`/,
    'a spoken HUD screen-capture request must call CUA before it can report a control failure');
  assert.match(hudCaptureContext.systemPrompt, /Do not infer that screen capture, computer control, or a permission session is unavailable or expired/,
    'stale transcript language must not make voice invent an expired capture session');

  const hudNoComputerContext = await realtimeExecutorContext({
    ...executorIdentity,
    request: 'Capture my current screen',
    origin,
    surface: 'chat-hud',
    voiceModel: 'voice-model',
    sessionModel: 'session-model',
    workbenchMemory: 'Cortex session workbench context:\nFile preview open: "/tmp/voice.ts", line 7.',
    signal: new AbortController().signal,
  });
  assert.doesNotMatch(hudNoComputerContext.systemPrompt, /mcp__computer_control__computer_use/,
    'a HUD turn without the Computer opt-in carries no CUA server, so it must not be told to call one');
} finally {
  globalThis.fetch = originalFetchForHud;
}

const fetchBeforeBuilder = globalThis.fetch;
let builderPreflightFetches = 0;
globalThis.fetch = (async () => {
  builderPreflightFetches += 1;
  throw new Error('Builder preflight must not call Cortex browser endpoints');
}) as typeof fetch;
try {
  const builderBrowserContext = await realtimeExecutorContext({
    ...executorIdentity,
    request: 'Open example.com in the browser and read the page',
    origin,
    cortexBuilder: true,
    voiceModel: 'voice-model',
    sessionModel: 'session-model',
    signal: new AbortController().signal,
  });
  assert.equal(builderPreflightFetches, 0,
    'Builder browser intent must be classified without mutating Cortex internal-browser state');
  assert.doesNotMatch(builderBrowserContext.systemPrompt, /^- builder-browser/m,
    'the retired Builder browser guide must not re-enter the Builder capability index');
  assert.match(builderBrowserContext.systemPrompt, /Cortex Builder is an in-app overlay/,
    'Builder browser-like requests must retain the current in-app Builder authority');
  assert.doesNotMatch(builderBrowserContext.systemPrompt, /^- internal-browser/m,
    'the Cortex browser guide must not appear in the Builder capability index');
  assert.match(builderBrowserContext.systemPrompt, /Product-surface browser authority and safety rules below still apply/);
  assert.match(builderBrowserContext.systemPrompt, /Never run git push, gh/);
} finally {
  globalThis.fetch = fetchBeforeBuilder;
}

const spokenFrenchRequest = "Veuillez m'aider à ouvrir le site coinmarketcap.com dans le navigateur de l'application et à y accéder";
const originalFetch = globalThis.fetch;
globalThis.fetch = (async (url: string | URL | Request, init?: RequestInit) => {
  const href = String(url);
  if (href.endsWith('/api/action-macro')) {
    return new Response('{}', { status: 200, headers: { 'Content-Type': 'application/json' } });
  }
  const body = typeof init?.body === 'string' ? JSON.parse(init.body) : {};
  const data = body.action === 'navigate'
    ? { url: 'https://coinmarketcap.com', title: 'CoinMarketCap' }
    : body.action === 'context-summary'
      ? { text: 'Current internal browser page:\nURL: https://coinmarketcap.com\nTitle: CoinMarketCap' }
      : {};
  return new Response(JSON.stringify(data), {
    status: 200,
    headers: { 'Content-Type': 'application/json' },
  });
}) as typeof fetch;
try {
  const completedNavigationContext = await realtimeExecutorContext({
    ...executorIdentity,
    request: spokenFrenchRequest,
    origin,
    voiceModel: 'voice-model',
    sessionModel: 'session-model',
    workbenchMemory: 'Cortex session workbench context:\nFile preview open: "/tmp/voice.ts", line 7.',
    signal: new AbortController().signal,
  });
  assert.equal(stripBrowserMemory(completedNavigationContext.prompt), spokenFrenchRequest,
    'the durable provider user row must remain the original spoken request');
  assert.match(completedNavigationContext.prompt, /navigation is already complete for the current turn/,
    'one-turn navigation state belongs in stripped runtime memory');
  assert.match(completedNavigationContext.prompt, /Continue every remaining part of the request/,
    'navigation preflight must not stop the executor from reading or interacting with the page');
  assert.match(completedNavigationContext.prompt, /File preview open: "\/tmp\/voice\.ts", line 7/,
    'realtime voice handoffs must retain bounded session workbench metadata');
  assert.doesNotMatch(completedNavigationContext.systemPrompt, /The Cortex host has already completed|Do not call any browser|Reply only with a brief confirmation/i,
    'one-turn navigation and confirmation-only policy must not poison the durable developer prompt');
} finally {
  globalThis.fetch = originalFetch;
}

const eventRouteSource = readFileSync('app/api/voice/realtime/events/route.ts', 'utf8');
const chatViewSource = readFileSync('components/chat/composer/ChatComposer.tsx', 'utf8');
const sessionsAppSource = readFileSync('components/SessionsApp.tsx', 'utf8');
const workbenchCoordinatorSource = readFileSync('components/session-workbench/useSessionWorkbenchCoordinator.ts', 'utf8');
const typedBrowserContextSource = readFileSync('components/session-workspace/attachBrowserContextToPrompt.ts', 'utf8');
const browserMainSource = readFileSync('electron/internal-browser-main.js', 'utf8');
const browserRouteSource = readFileSync('app/api/internal-browser/route.ts', 'utf8');
const browserSkillSource = readFileSync('cortex-skills/internal-browser/SKILL.md', 'utf8');
const executorContextSource = readFileSync('lib/voice/realtime-executor-context.ts', 'utf8');
const realtimeSessionSource = readFileSync('lib/voice/codex-realtime-session.ts', 'utf8');
const preloadSource = readFileSync('electron/preload.js', 'utf8');
assert.match(eventRouteSource, /cortex\/realtime\/browser-opened[\s\S]*browser_opened/);
assert.match(chatViewSource, /event\.type === 'browser_opened'[\s\S]*onRealtimeBrowserOpenedRef\.current/);
assert.match(sessionsAppSource, /onRealtimeBrowserOpened=\{\(\) => setBrowserOpen\(true\)\}/);
assert.match(sessionsAppSource, /action: 'clear-context', workspaceOwner: currentBrowserWorkspaceOwner\(\)/,
  'renderer Clear must target only the active session Browser owner');
assert.match(sessionsAppSource, /action: 'stop', workspaceOwner: currentBrowserWorkspaceOwner\(\)/,
  'renderer Close must stop only the active session Browser owner');
assert.equal(
  [...sessionsAppSource.matchAll(/cleanupSessionWorkbenchOwner\(`session:\$\{provider\}:\$\{sessionId\}`\)/g)].length,
  2,
  'single-session and project deletion must clean the provider-qualified workbench owner',
);
assert.match(typedBrowserContextSource, /readSessionWorkbenchContextMemory\(workbenchOwner\)/,
  'typed local turns must include bounded session workbench metadata');
assert.match(sessionsAppSource, /browserMemory,\s*browserContext\.workspaceOwner,\s*\(approval\)/,
  'first-turn Browser authority must use the owner captured with hidden context, not later visible state');
assert.match(typedBrowserContextSource, /This navigation is already complete for the current turn[\s\S]*Continue every remaining part of the request/,
  'typed pre-navigation must carry the same continue-after-navigation contract as realtime voice');
assert.match(browserMainSource, /applyActiveViewBounds\(\{ promote: !wasVisible && state\.bounds\.visible \}\)/);
assert.match(browserMainSource, /removeChildView\(active\.view\)[\s\S]*addChildView\(active\.view\)/);
assert.match(browserMainSource, /webContents\.send\('internal-browser:opened'/);
assert.match(browserMainSource, /case 'page-text'/,
  'the native browser must expose bounded visible page text');
assert.match(browserMainSource, /case 'click':[\s\S]*actionTarget\(body, \{ required: true \}\)/,
  'native click actions must require a validated target');
assert.match(browserRouteSource, /requiredFiniteBodyNumber\(body, 'deltaY'\)/,
  'the Next trust boundary must reject malformed scroll payloads before proxying');
assert.match(browserRouteSource, /optionalFiniteBodyNumber\(body, 'deltaX', 0\)/,
  'the Next trust boundary must default omitted horizontal scroll to zero before proxying');
assert.match(browserMainSource, /optionalFiniteActionNumber\(body, 'deltaX', 0\)/,
  'the native browser must share the optional horizontal-scroll contract');
assert.match(browserRouteSource, /Cortex Browser requires the Cortex desktop app\./,
  'web-only browser requests must fail closed instead of starting a second browser');
assert.doesNotMatch(browserRouteSource, /`session:\$\{agentCapability\}`/,
  'signed Browser capabilities already carry the exact provider-qualified workbench owner');
assert.match(browserMainSource, /case 'adopt-workspace-owner':\s*return adoptWorkspaceOwner\(body\)/,
  'native Browser workspaces must move from draft to durable session ownership');
assert.match(browserMainSource, /searchParams\.get\('screenshot'\) === '1'/,
  'native agent snapshots must use the same explicit screenshot opt-in');
assert.match(browserSkillSource, /context-summary action contains only selected\/attached context plus diagnostics/,
  'provider guidance must distinguish selected context from whole-page text');
assert.match(browserSkillSource, /never invent selector or direction\/amount payloads/,
  'provider guidance must document the strict coordinate contract');
assert.match(browserSkillSource, /Only use GET \?screenshot=1 when the task explicitly requires visual inspection/,
  'provider guidance must keep routine browser reads free of large screenshots');
assert.match(executorContextSource, /Any earlier voice-only instruction[\s\S]*does not apply to this executor turn/,
  'typed resumes of voice-created sessions must supersede the poisoned legacy instruction');
assert.doesNotMatch(realtimeSessionSource, /computerControlSpawnSpec/,
  'the realtime speech process must never attach Computer MCP directly');
assert.match(realtimeSessionSource, /computerControl:\s*null/,
  'the realtime speech process must delegate Computer work through its relay tool to the durable CLI turn');
assert.match(realtimeSessionSource, /dispatchChatHudComputerRequest\(session, spokenText\)/,
  'a completed HUD computer transcript must create a host-side relay job even when speech declines to call its tool');
assert.match(preloadSource, /onOpened:[\s\S]*internal-browser:opened/);
assert.match(workbenchCoordinatorSource, /resolveSessionWorkbenchOwner\(payload\?\.workspaceOwner \|\| ownerKey\)/,
  'native browser events must resolve the emitted session owner');
assert.match(workbenchCoordinatorSource, /openSessionWorkbenchTab\(eventOwner/,
  'native browser events must open the resolved owner workbench');
assert.match(workbenchCoordinatorSource, /internalBrowser\?\.onOpened\?\.\(onOpened\)/,
  'native browser opens must route to their exact session workbench owner');
assert.doesNotMatch(sessionsAppSource, /internalBrowser\?\.onOpened\?\.\(/,
  'browser opens must not reveal a global dock outside the owner-scoped workbench');
console.log('realtime browser context verification passed');
