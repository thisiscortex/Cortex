import type { MiniAppCapability } from './miniapp-manifest';
import { MINIAPP_CLI_SDK_VENDOR_DIR, miniAppCliSdkSource } from './cli-sdk-source';
import { CORTEX_NATIVE_BUILD_SCRIPT, CORTEX_NATIVE_BUN_VERSION, CORTEX_NATIVE_PACKAGE_MANAGER, CORTEX_NATIVE_RUN_SCRIPT } from './local-runtime/package-contract';
import { MINIAPP_REQUESTED_ACTION_CONTRACT, type MiniAppRequestedAction } from './native-setup-action';

const APP_AUTHORING_INTENT = /(?:\b(?:create|build|generate|make|write|prototype|add|update|modify|edit|extend|integrate|expand|extend|package|convert|port|migrate|wrap|upgrade|turn(?=[\s\S]{0,80}\binto\b)|want|need)\b)(?:[\s\S]{0,80})(?:\bhtml\b|\bapp\b|application|widget|dashboard|tool|\belectron\b|\bdmg\b)/i;
const INSTALL_AS_APP_INTENT = /\binstall\s+as\s+app\b|\binstalled\s+app\b/i;
const PREVIEW_APP_INTENT = /\b(?:run|preview|try|test)\s+(?:this\s+)?(?:app|application)\b/i;
const NEGATED_ACTION_CLAUSE = /\b(?:do\s+not|don't|not\s+yet)\b[^.!?\n]{0,48}/gi;
const LLM_INTENT = /\b(?:llm|ai|artificial intelligence|chatgpt|gpt(?:-?\d+)?|claude|gemini|grok|muse|ollama|chatbot|copilot|language model)\b/i;
const MANUAL_CREDENTIAL_INTENT = /(?:api[\s_-]*key|own\s+(?:api\s+)?key|bring\s+your\s+own\s+key|byok|base[\s_-]*url|custom\s+(?:model\s+)?endpoint|openai[\s_-]*compatible)/i;
// Scope negation to its clause so an affirmative fallback after “but”
// still counts. Mentioning a credential only to reject it is not consent to it.
const NEGATED_CREDENTIAL_CLAUSE = /(?:\b(?:without|never|do\s+not|does\s+not|don't|doesn't|not\s+requiring)\s+|\bno\s+(?=(?:api|keys?|byok|custom|base)\b))(?:(?!\b(?:but|however)\b|[.;!?\n])[\s\S])*/gi;
/** Shared by every branch that wires the CLI SDK: the hosted preview serves the same transport. */
const PREVIEW_CLI =
  ` Cortex's hosted HTML preview serves the same window.miniAppCli transport (read-only, private scratch folder, prompt and model only) to a page that uses it, so the page works unchanged in the preview: never tell the user to open the installed app to chat, and handle only a missing CLI or a failed run. The hosted page is plain scripts without a bundler, so it cannot import a bare @cortex/miniapp-cli-sdk specifier or a bundle-only entry: have the script the HTML loads call window.miniAppCli.request('run', { prompt }, { onEvent }) and request('status', {}) directly, and share that one code path with the native build instead of starting the chat only from a native-only module. In an Electron app and in the hosted preview the user picks the provider in Cortex\'s own control (the AI menu of the installed Electron app, a small "AI" pill Cortex draws over the hosted preview), so never add provider, folder or write-access UI there or tell the user to look for one in the page. A Tauri app has no such Cortex control: its sidecar must call listCliProviders(), let the user choose among the installed providers in the app\'s own UI only when the native Tauri bridge is present (the preview already has Cortex\'s pill), apply the choice through a dedicated Tauri command and never as a field of the page\'s run request, persist it in app data, and keep the read-only sandbox unless the user opts in to a sandbox the chosen provider qualifies. Do not hard-code one provider unless the user asked for exactly that one.`;
const COMPUTER_USE =
  ` Computer control (the AI looking at and operating other desktop apps) is available only from a native Electron or Tauri app, through the SDK's computerUse grant (Codex and Claude only). In an Electron app the kit's Computer control menu already owns setup, app choice, consent, permission checks, the always-visible indicator and Stop: do not build any of that in the page, do not add a computer-control field to the run request, and declare the "computer:control" capability in cortex-miniapp.json. In a Tauri app the Rust side must show its own native consent, install the driver with the SDK's computer-use entrypoint into the app data folder, pass the grant to the sidecar only through MINIAPP_CLI_COMPUTER_USE and MINIAPP_CLI_COMPUTER_DATA_DIR, draw its own indicator and call computerStop for Stop; the page may only call stopComputer(). macOS Accessibility and Screen Recording are granted to the mini app itself, and an ad-hoc signed rebuild loses them. Never promise it works in Cortex's hosted preview or with other providers.`;
const ELECTRON_INTENT = /\belectron\b/i;
const TAURI_INTENT = /\btauri\b/i;
const NATIVE_DESKTOP_INTENT = /\b(?:native|desktop)\s+(?:app|application)\b|\b(?:app|application)\s+(?:native|desktop)\b/i;
// A DMG is a copy of the app that runs without Cortex, so it needs a native runtime.
const DMG_INTENT = /\bdmg\b/i;
const CONVERSATIONAL_AI_INTENT = /\b(?:assistant|chat(?:bot)?|conversation|question|answer|query|search)\b/i;
const STANDALONE_CLI_INTENT = /\b(?:codex|claude|agent)?\s*cli\b|command[\s-]*line\s+agent|(?:connect|call|use)\s+(?:codex|claude)\b/i;
const STANDALONE_CLI_SESSION_INTENT = /\b(?:persist(?:ent)?|resume|session|history)\b/i;
const CORTEX_HOST_AI_INTENT = /\b(?:ag-?ui|cortex\s+app\s+sdk)\b|window\.cortexApp\.llm\.invoke|(?:use|through)\s+(?:ai|llm|model)[\s\S]{0,24}\bcortex\b|(?:ai|llm)[\s\S]{0,24}(?:by|of)\s+cortex/i;

const NATIVE_CAPABILITY_PATTERNS = [
  ['tasks:schedule', /\b(?:schedule|scheduled|cron)\b/i],
  ['database:sqlite', /\bsqlite\b|native\s+database/i],
  ['native:node', /\bnode(?:\.js)?\s+(?:main|process|runtime)\b|main\s+process/i],
  ['native:rust', /\brust\b|rust\s+command/i],
  ['native:binary', /\b(?:native\s+binary|sidecar|\.node\s+module)\b|binary\s+native/i],
  ['computer:control', /\bcomputer[\s-]*use\b|\bcua[\s-]*driver\b|(?:control|operate|drive)\s+(?:the\s+|my\s+)?(?:computer|desktop|other\s+apps?)/i],
  ['protocol:custom', /\bcustom\s+protocol\b|deep\s+link\s+riêng|protocol\s+riêng/i],
  ['file-associations', /\bfile\s+association\b/i],
] as const;

const BASE_GUIDANCE = [
  'Cortex can turn a provider-authored local HTML file into an independently launchable desktop app. Create a complete HTML entry file and tell the user to use its “Install as app” action when it is ready. Cortex performs install or update only after explicit user action; never claim installation succeeded from provider output alone.',
  'Use the simplest source shape that satisfies the request. If one HTML entry plus local assets is enough, do not add package.json, a framework, cortex-miniapp.json, Electron, Tauri, a package manager, or native scaffolding merely for possible future growth. Cortex detects the project automatically from the HTML artifact and current session directory; do not ask the user to choose a folder, project root, or runtime.',
  'Treat this as local artifact authoring in the current session project. Do not invoke Sites, a hosting connector, or a web publishing workflow unless the user explicitly asks to host or publish the app on the web; Install as app, local preview, native packaging, and Cortex Store publication are separate flows.',
  'For structured app state that must survive hosted-to-native runtime changes, feature-detect and use window.cortexApp.storage.get/set/delete/keys/transaction. It is app-scoped JSON storage managed by Cortex; never store credentials or secrets there. Browser localStorage/IndexedDB remain runtime-local and must not be described as portable.',
  'A hosted app may open bounded same-app windows with window.cortexApp.windows.open({ name, path, title, width, height }). The path must be an HTML file captured in the immutable project snapshot (use cortex-miniapp.json include for a page not otherwise referenced). Use windows.list/focus/close for lifecycle; do not use window.open or claim arbitrary browser/native window authority.',
  'A hosted app may run one sandboxed hidden page with window.cortexApp.background.start({ path }), then query status() or stop(). The path must be a captured HTML file. That page receives only portable storage, app.info and self-stop; it has no LLM, window, file, process or Node authority. It stops when the app\'s final visible window closes and is not a scheduler, launch-at-login service or OS daemon.',
  'If cortex-miniapp.json is actually needed, it MUST include schemaVersion: 1 and entry, with capabilities/include as exact normalized project-relative metadata. Do not invent fields, commands, environment values, tokens, grants, repositories, or build scripts.',
  'For desktop notifications, call window.cortexApp.permissions.request(2) from an explicit user action, then window.cortexApp.notifications.show({ title, body }). Chromium Notification.requestPermission/new Notification are denied inside installed-app partitions; never fall back to alert().',
];

const SHARED_AG_UI_GUIDANCE = [
  'The user wants LLM/AI behavior. The primary integration MUST feature-detect and call window.cortexApp.llm.invoke({ threadId, runId, messages, tools }). Cortex supplies its currently selected provider, model, subscription login, and shared App AG-UI lifecycle.',
  'Application tool calls returned by llm.invoke are proposals for this HTML app to execute in its own state. They are not host tool authority.',
];

export interface InstalledAppAuthoringIntent {
  appRequested: boolean;
  requestedAction: MiniAppRequestedAction;
  llmRequested: boolean;
  manualCredentialsRequested: boolean;
  standaloneCliRequested: boolean;
  standaloneCliPersistentSessionRequested: boolean;
  /** An Electron app vendors the CLI SDK even when this message does not mention AI. */
  cliSdkRequired: boolean;
  cortexHostAiRequested: boolean;
  nativeRuntimeRequested: 'electron' | 'tauri' | 'auto' | null;
  nativeCapabilitiesRequested: MiniAppCapability[];
}
export function installedAppAuthoringIntent(message: string): InstalledAppAuthoringIntent {
  const authorRequested = APP_AUTHORING_INTENT.test(message);
  const affirmativeMessage = message.replace(NEGATED_ACTION_CLAUSE, ' ');
  const installRequested = INSTALL_AS_APP_INTENT.test(affirmativeMessage);
  const previewRequested = PREVIEW_APP_INTENT.test(affirmativeMessage);
  const requestedAction: MiniAppRequestedAction = previewRequested ? 'preview' : installRequested ? 'install' : authorRequested ? 'author' : 'none';
  const appRequested = requestedAction !== 'none';
  const mayAuthor = requestedAction !== 'preview';
  const manualCredentialsRequested = mayAuthor && appRequested
    && MANUAL_CREDENTIAL_INTENT.test(message.replace(NEGATED_CREDENTIAL_CLAUSE, ' '));
  const electronRequested = mayAuthor && appRequested && ELECTRON_INTENT.test(message);
  const tauriRequested = mayAuthor && appRequested && TAURI_INTENT.test(message);
  const nativeDesktopRequested = mayAuthor && appRequested && (NATIVE_DESKTOP_INTENT.test(message) || DMG_INTENT.test(affirmativeMessage));
  const explicitStandaloneCliRequested = mayAuthor && appRequested && STANDALONE_CLI_INTENT.test(message);
  const cortexHostAiRequested = mayAuthor && appRequested && CORTEX_HOST_AI_INTENT.test(message);
  const llmRequested = mayAuthor && appRequested && (manualCredentialsRequested || explicitStandaloneCliRequested || cortexHostAiRequested || LLM_INTENT.test(message));
  let nativeRuntimeRequested: InstalledAppAuthoringIntent['nativeRuntimeRequested'] = electronRequested !== tauriRequested
    ? electronRequested ? 'electron' : 'tauri'
    : nativeDesktopRequested ? 'auto' : null;
  const standaloneCliRequested = appRequested && (explicitStandaloneCliRequested
    || (llmRequested && !manualCredentialsRequested && !cortexHostAiRequested));
  if (standaloneCliRequested && nativeRuntimeRequested === null) nativeRuntimeRequested = 'auto';
  const standaloneCliPersistentSessionRequested = standaloneCliRequested
    && (STANDALONE_CLI_SESSION_INTENT.test(message) || CONVERSATIONAL_AI_INTENT.test(message));
  return {
    appRequested,
    requestedAction,
    llmRequested: llmRequested || standaloneCliRequested,
    manualCredentialsRequested,
    standaloneCliRequested,
    standaloneCliPersistentSessionRequested,
    cliSdkRequired: standaloneCliRequested || ((nativeRuntimeRequested === 'electron' || nativeRuntimeRequested === 'auto')
      && !cortexHostAiRequested && !manualCredentialsRequested),
    cortexHostAiRequested,
    nativeRuntimeRequested,
    nativeCapabilitiesRequested: mayAuthor && appRequested
      ? NATIVE_CAPABILITY_PATTERNS.flatMap(([capability, pattern]) => pattern.test(message) ? [capability] : [])
      : [],
  };
}

export function installedAppAuthoringSystemPrompt(message: string): string {
  const intent = installedAppAuthoringIntent(message);
  if (!intent.appRequested) return '';
  const requestedAction = MINIAPP_REQUESTED_ACTION_CONTRACT[intent.requestedAction];
  const context = `CORTEX_APP_AUTHORING_CONTEXT app_requested=true requested_action=${intent.requestedAction} ui_action=${requestedAction.uiAction ?? 'none'} ui_label=${requestedAction.label ? JSON.stringify(requestedAction.label) : 'none'} llm_requested=${intent.llmRequested} manual_credentials_requested=${intent.manualCredentialsRequested} standalone_cli_requested=${intent.standaloneCliRequested} standalone_cli_persistent_session_requested=${intent.standaloneCliPersistentSessionRequested} cortex_host_ai_requested=${intent.cortexHostAiRequested} native_runtime_requested=${intent.nativeRuntimeRequested ?? 'none'} native_capabilities_requested=${intent.nativeCapabilitiesRequested.join(',') || 'none'}.`;
  const actionGuidance = intent.requestedAction === 'install' ? [
    'The user used ordinary “install on my computer / open like a normal app” language. This requests Cortex Install as app, not Electron, Tauri, SwiftUI, Xcode, a browser extension or another unmanaged desktop project. Keep or author the transcript-proven root HTML entry and use the exact host action “Install as app”. Stay hosted unless the requested capabilities independently require an accepted native runtime.',
    'Never replace this request with a SwiftUI/Xcode project or claim that an OS-native project is the installed Cortex app. The Installed App identity, launcher and standalone shell belong to Cortex.',
  ] : intent.requestedAction === 'preview' ? [
    'The user asked to run, open, test or preview the existing Mini App. The exact host action is “Run”. Do not modify or re-scaffold the project, and do not start http.server, Vite, Next, another preview server, file://, npm/npx/pnpm/yarn, bun run cortex:run, Electron, Tauri or an OS app directly.',
    'Resolve the existing transcript-proven index.html and present its exact absolute path so the Mini App bar can bind it. If the bar is already visible, use or tell the user to use its “Run” button. Native execution still follows the visible Install as app → Prepare native → Install dependencies → Build native → Install native → Run gates; name the exact next visible action and never bypass it with a command.',
  ] : [];
  const vendorSdk = `Vendor the bundled SDK from ${miniAppCliSdkSource()} into this native project at ${MINIAPP_CLI_SDK_VENDOR_DIR}, then declare it in package.json dependencies as file:${MINIAPP_CLI_SDK_VENDOR_DIR}. Copy only package.json plus the files its package.json "files" list names (never examples, tests or scripts); do not reimplement it, use an absolute dependency in the finished project, or fetch an unpublished registry package.`;
  const nativeGuidance = intent.nativeRuntimeRequested ? [
    intent.nativeRuntimeRequested === 'auto'
      ? `The user explicitly requested a native desktop expansion without naming a runtime. Treat that as accepted native scope: inspect the existing project and conversation, preserve its AI/database behavior, keep the transcript-proven HTML as renderer/fallback, choose Electron by default for an existing HTML/JavaScript app, direct provider CLI SDK, Node or SQLite integration, and choose Tauri only when the existing source or requirements clearly favor Rust or a smaller runtime. ${intent.cortexHostAiRequested ? 'The user explicitly requested Cortex-hosted AI, so preserve window.cortexApp.llm.invoke through the native Cortex bridge.' : 'Existing native AI must use the bundled Mini App CLI SDK instead of window.cortexApp.llm.invoke.'} Do not stop at hosted Install as app, do not replace the project with an unmanaged SwiftUI app, and do not ask the user to repeat “Electron or Tauri”.`
      : `The user explicitly requested the ${intent.nativeRuntimeRequested === 'electron' ? 'Electron' : 'Tauri'} runtime. Keep the transcript-proven HTML file as the install anchor and keep all source in the current session project; do not create a second app identity, repository, or chat.`,
    `Every native Mini App uses one package contract for both Electron and Tauri: project-root index.html, packageManager "${CORTEX_NATIVE_PACKAGE_MANAGER}", bun.lock as the only JavaScript lockfile, project-owned src/, generated dist/index.html, and package.json scripts "${CORTEX_NATIVE_BUILD_SCRIPT}" and "${CORTEX_NATIVE_RUN_SCRIPT}". Cortex executes only "bun run ${CORTEX_NATIVE_BUILD_SCRIPT}" to create dist/ and "bun run ${CORTEX_NATIVE_RUN_SCRIPT}" to run the managed revision. Never create package-lock.json, npm-shrinkwrap.json, pnpm-lock.yaml, yarn.lock or bun.lockb; never invoke npm, npx, pnpm or yarn from those scripts. Do not finish native source authoring without bun.lock. If it is absent, run exactly "bun install --lockfile-only --ignore-scripts" to create it; this is required even when the user says not to install dependencies, because lockfile-only installs no package and must leave no node_modules or lifecycle-script output. Use the installed Bun ${CORTEX_NATIVE_BUN_VERSION} and do not ask the user to choose a package manager.`,
    ...(intent.nativeRuntimeRequested !== 'tauri' ? [
      'An Electron source profile uses runtime adapter cortex-electron-v1, an exact Electron 45.x.y dependency, package.json#main set to electron/main.cjs, and an optional electron/preload.cjs. The cortex:build script owns renderer compilation into dist/; cortex:run starts the app from the managed workspace. Apart from the script-disabled lockfile-only command above, do not install dependencies, build, or run native project code until Cortex presents and the user accepts the exact source preflight/native trust gate.',
      intent.standaloneCliRequested
        ? 'For native AI, vendor @cortex/miniapp-cli-sdk and keep provider/cwd/sandbox/session authority in Electron main. Cortex injects the UUID-bound bootstrap automatically: portable storage and app.info remain local-first when Cortex is closed, while app.openCortex is host-bound; do not expose or call window.cortexApp.llm.invoke. A sandboxed context-isolated preload exposes only the SDK browser transport and explicitly allowed app methods; never expose process.env, raw IPC, credentials, child processes, ipcRenderer, require or Node primitives.'
        : `Cortex injects the native bootstrap automatically and rewrites only the packaged main entry; app source must not load a bridge module or install its own main handler. The bootstrap pins userData/sessionData to the Installed App UUID and keeps window.cortexApp.storage local-first on the same portable store even when Cortex is closed. A sandboxed context-isolated preload may expose a typed facade whose methods call only ipcRenderer.invoke("cortex-miniapp:bridge-call", { method, params }) for the documented storage.*, ${intent.cliSdkRequired ? '' : 'llm.invoke, '}app.info and app.openCortex methods. Storage is local; ${intent.cliSdkRequired ? 'app.openCortex remains' : 'llm.invoke and app.openCortex remain'} host-bound. Never expose the module path, endpoint, token, process.env, raw transport, ipcRenderer, require or Node primitives to the renderer.`,
      ...(intent.cliSdkRequired && !intent.standaloneCliRequested ? [
        vendorSdk,
        'The finished Electron app and its DMG must work without Cortex, with full access to the SDK contract: Electron main owns createCliAgent (status, run with streamed events, cancel, provider-owned sessions) and the preload exposes it as window.miniAppCli with the SDK browser transport shape request(method, params, options), the one connectCli consumes. Move any existing window.cortexApp.llm.invoke call to that transport. If the app has no AI feature, add the wiring only and do not invent AI UI.' + COMPUTER_USE + PREVIEW_CLI,
      ] : []),
      'Cortex can prepare, build, install, open and atomically update an eligible Electron app locally after its separate confirmations. Do not claim a native runtime was built or installed until the host visibly confirms it; keep the hosted HTML fallback usable while those gates are pending.',
    ] : [
      'A Tauri source profile uses runtime adapter cortex-tauri-v1, Tauri v2 config/crate under src-tauri/, build.frontendDist set to ../dist, an exact @tauri-apps/cli 2.x.y, Cargo.lock and valid capability/sidecar declarations. The cortex:build script owns frontend compilation into dist/; cortex:run starts Tauri from the managed workspace. Tauri WebView/local app data is isolated by the UUID-derived bundle identifier; use app-authored localStorage/IndexedDB or an explicitly declared Tauri storage plugin and do not assume the Electron-only window.cortexApp native bridge exists. Cortex can inspect, trust-copy, prepare frozen Bun/Cargo dependencies, compile a verified local .app, install/update it atomically and attach native PID/log debugging after separate exact-revision confirmations. Keep the hosted HTML fallback usable and do not claim a Tauri binary was built or installed until Cortex returns those receipts.',
    ]),
  ] : intent.nativeCapabilitiesRequested.length ? [
    'The requested features appear to require a native runtime. Explain which exact capabilities exceed the hosted Mini App runtime and propose Electron or Tauri in the ordinary chat, but do not create native scaffolding or mutate the runtime until the user accepts that Cortex suggestion.',
    'Keep the existing HTML artifact and hosted app usable while waiting. Native trust remains a separate confirmation before any later local compile or install.',
  ] : [];
  if (intent.standaloneCliRequested) {
    return [
      context,
      ...BASE_GUIDANCE,
      ...actionGuidance,
      ...nativeGuidance,
      'The user explicitly wants the Mini App to call a locally installed agent CLI without depending on Cortex. This requires a native Electron main process or Tauri/Node sidecar, because a page cannot spawn a CLI itself and only sends prompts through the window.miniAppCli transport. If no native runtime is selected, propose Electron or Tauri in the ordinary chat and wait for acceptance before scaffolding it.',
      'Use @cortex/miniapp-cli-sdk only from the trusted native process. Version 0.5 qualifies "codex", "claude", "meta" (Muse Code), "antigravity", "grok" and "kimi"; Local LLM is intentionally excluded. Call listCliProviders() and select only a listed sandbox because workspace-write is qualified only for Codex, Claude and Grok. Tauri may wrap the package sidecar. The renderer may use only the Node-free browser entrypoint and an app-owned preload/command transport.' + COMPUTER_USE + PREVIEW_CLI,
      vendorSdk,
      ...(intent.standaloneCliPersistentSessionRequested ? [
        'The user explicitly wants a saved CLI conversation. Create the agent with persistSession: true, save the returned provider sessionId only in app-owned native storage, and pass it back as process-side sessionId after relaunch. Later run() calls on the same agent automatically resume it. The ordinary provider transcript is the single source of truth and Cortex will list it under the same provider and cwd; do not import, copy, mirror or post the session into Cortex.',
      ] : [
        'Read listCliProviders() before choosing session policy. Keep Codex, Claude or Muse Code ephemeral unless the user asks to save or resume it. Antigravity, Grok and Kimi expose ephemeral:false and therefore create provider-owned persistent sessions by default; never pass persistSession:false/ephemeral:true or claim those providers are one-shot.',
      ]),
      'Provider authentication comes only from the user\'s existing selected CLI login. Do not ask for an API key, base URL or model endpoint, and do not call a provider HTTP API directly.',
      'Never expose or accept provider, CLI executable, cwd, argv, environment, provider auth, child process, raw tool command or danger-full-access in renderer/model input. Keep read-only as the default; workspace-write requires the app\'s own exact-revision native disclosure. Do not call or discover Cortex as a fallback, and do not claim another provider is qualified by this SDK version.',
    ].join(' ');
  }
  if (!intent.llmRequested) {
    return [
      context,
      ...BASE_GUIDANCE,
      ...actionGuidance,
      ...nativeGuidance,
      'The user did not ask for LLM/AI behavior. Do not invent AI chat, generation, summarization, provider/model controls, API-key fields, or model endpoint calls.',
    ].join(' ');
  }
  if (!intent.manualCredentialsRequested) {
    return [
      context,
      ...BASE_GUIDANCE,
      ...actionGuidance,
      ...nativeGuidance,
      ...SHARED_AG_UI_GUIDANCE,
      'Do not ask for, store, or transmit an API key. Do not show provider, API-key, base-URL, endpoint, or model configuration fields, and do not call OpenAI, Anthropic, Ollama, localhost LLM, or other model endpoints directly.',
      'Outside an installed Cortex app, show a concise “Install or open this app from Cortex to use AI” state; do not fall back to credentials unless the user explicitly asks for that fallback.',
    ].join(' ');
  }
  return [
    context,
    ...BASE_GUIDANCE,
    ...actionGuidance,
    ...nativeGuidance,
    ...SHARED_AG_UI_GUIDANCE,
    'The user explicitly asked for manual provider credentials or an endpoint. Keep Cortex AG-UI as the default and first path whenever window.cortexApp?.llm?.invoke is available.',
    'Add manual provider configuration only as an optional fallback behind an explicit user choice. Use a password input for the key; keep the raw key in memory for the current page only; never embed, log, copy into prompts, localStorage, IndexedDB, files, URLs, analytics, or app state, and never claim it is securely remembered.',
    'Use the manual path only when the Cortex bridge is unavailable or the user explicitly switches to it. Clearly say that manual mode sends app content directly to the chosen provider and is not managed by Cortex.',
    'Prefer fixed provider endpoints whose origins are visible in the HTML at install time. Do not silently accept or redirect to an arbitrary origin; if the requested custom endpoint cannot work inside the installed-app origin allowlist, explain that limitation instead of weakening Cortex security.',
  ].join(' ');
}
