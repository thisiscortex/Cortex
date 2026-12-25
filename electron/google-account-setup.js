'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { captureExpression, capturePlan, pageOriginAllowed, sanitizeCapturedValues } = require('./crm-oauth-capture');

// Start on project creation, not the project list: the list's filter UI was
// the step that broke (it can be absent, redesigned or localized). A device
// that already has a project is sent straight to it by the scanner.
const START_URL = 'https://console.cloud.google.com/projectcreate?hl=en';
// Google's own sign-in can pass through account pages (security checkup,
// recovery prompts, "simplify sign-in"). Those are part of signing in, so the
// window stays visible for the user there; the scanner never runs on them.
const SIGN_IN_ORIGINS = new Set([
  'https://accounts.google.com',
  'https://accounts.youtube.com',
  'https://myaccount.google.com',
  'https://gds.google.com',
]);
const PINNED_GOOGLE_ORIGINS = new Set(['https://console.cloud.google.com', ...SIGN_IN_ORIGINS]);
// A signed-out browser is sent to Google's sign-in for its country
// (accounts.google.com.vn, accounts.google.co.uk, accounts.google.de). Only
// that exact shape of Google-owned host counts, never a lookalike.
const COUNTRY_SIGN_IN_ORIGIN = /^https:\/\/accounts\.google\.(?:com?\.[a-z]{2}|[a-z]{2,3})$/;
const isSignInOrigin = origin => SIGN_IN_ORIGINS.has(origin) || COUNTRY_SIGN_IN_ORIGIN.test(origin);
const isPinnedOrigin = origin => PINNED_GOOGLE_ORIGINS.has(origin) || COUNTRY_SIGN_IN_ORIGIN.test(origin);
// Hosts whose cookies make up the browser's Google sign-in.
const GOOGLE_COOKIE_DOMAIN = /(^|\.)(google\.com|youtube\.com|googleapis\.com|gstatic\.com)$/i;
const DEADLINE = 4 * 60_000;
const SCAN_INTERVAL = 1_350;
// A scanner step that waits on the page longer than this has met a Google
// page it does not recognize. Fail with that step's name instead of spinning
// until the overall deadline with no clue for the user or the error report.
const STALL_LIMIT = 45_000;
const STALL_EXEMPT = new Set(['google-account-needs-terms', 'creating-google-project', 'waiting-for-google-project']);
// The console's desktop layout. Google hides or collapses controls the wizard
// needs below it, so a smaller window is laid out at this size and scaled down.
const LAYOUT = { width: 1440, height: 900 };
const traceSetup = process.env.CORTEX_GOOGLE_SETUP_TRACE === '1';

function originOf(raw) {
  try {
    const url = new URL(raw);
    return url.username || url.password ? '' : url.origin;
  } catch { return ''; }
}

const LOG_LIMIT = 256 * 1024;
// A log line carries only short labels: phases, scanner step names, origins,
// counts and error codes. Anything else (page text, paths, queries, project
// IDs, e-mail addresses, tokens) is dropped here, so the file is safe to attach
// to a bug report.
const SAFE_DETAIL = /^[A-Za-z0-9:._ =/,-]{0,160}$/;

function createGoogleAccountSetup({ BrowserWindow, ipcMain, electronSession, getWindow, getAppUrl, partition, saveClient, readClientIdentity, updateAudience, pendingProjectFile, isTrustedCaller, logFile, openBrowserPage }) {
  const capture = capturePlan('google');
  let flow;
  // A persistent trace of every connect attempt, always on, so a failure on
  // another machine can be diagnosed from one file. Never throws.
  function note(event, detail = '') {
    try {
      if (!logFile) return;
      const text = String(detail);
      const line = `${new Date().toISOString()} ${event}${text && SAFE_DETAIL.test(text) ? ' ' + text : ''}\n`;
      fs.mkdirSync(path.dirname(logFile), { recursive: true, mode: 0o700 });
      try {
        if (fs.statSync(logFile).size > LOG_LIMIT) {
          const tail = fs.readFileSync(logFile, 'utf8').slice(-LOG_LIMIT / 2);
          fs.writeFileSync(logFile, tail.slice(tail.indexOf('\n') + 1), { mode: 0o600 });
        }
      } catch { /* no file yet */ }
      fs.appendFileSync(logFile, line, { mode: 0o600 });
    } catch { /* logging must never affect the flow */ }
  }
  // A project created by an earlier attempt, kept on disk (only the public
  // project ID) so a retry or an app restart opens it instead of spending
  // another of the account's few project slots. Cleared once setup finishes.
  const PROJECT_ID = /^[a-z][a-z0-9-]{4,28}[a-z0-9]$/;
  const readPendingProject = () => {
    try {
      const value = JSON.parse(fs.readFileSync(pendingProjectFile, 'utf8'))?.projectId;
      return PROJECT_ID.test(value) ? value : '';
    } catch { return ''; }
  };
  const writePendingProject = (projectId) => {
    if (!pendingProjectFile) return;
    try {
      if (!projectId) return fs.rmSync(pendingProjectFile, { force: true });
      fs.mkdirSync(path.dirname(pendingProjectFile), { recursive: true, mode: 0o700 });
      fs.writeFileSync(pendingProjectFile, JSON.stringify({ projectId }) + '\n', { mode: 0o600 });
    } catch { /* best effort: worst case one extra project */ }
  };
  let createdProjectId = pendingProjectFile ? readPendingProject() : '';

  function clear(current = flow, discard = false) {
    if (!current) return;
    clearInterval(current.timer);
    current.values = {};
    const window = current.window;
    current.window = null;
    if (!window || window.isDestroyed()) return;
    if (current.shared && !discard) consentTab = window;
    // An Internal Browser tab is the user's: a finished or failed setup leaves
    // it on screen instead of making it vanish under them.
    if (current.shared && !discard) window.webContents.disableDeviceEmulation?.();
    else window.destroy();
  }

  function finish(current, phase, reason) {
    if (current !== flow) return;
    if (traceSetup && phase === 'error') {
      console.info('[google-account-setup]', reason, current.phase, current.progress);
    }
    note('finish', `${phase}${typeof reason === 'string' ? ' reason=' + reason : ''} from=${current.phase} progress=${current.progress} attempts=${current.attempts.size}`);
    current.phase = phase;
    current.assistStep = undefined;
    if (phase === 'error' && typeof reason === 'string' && /^[a-z0-9:-]{1,80}$/.test(reason)) current.reason = reason;
    clear(current);
  }

  function status() {
    return flow ? {
      phase: flow.phase,
      progress: flow.progress,
      ...(flow.phase === 'error' && flow.reason ? { reason: flow.reason } : {}),
      ...(flow.phase === 'assist' ? { reason: flow.assistStep } : {}),
      ...(flow.phase === 'ready' && flow.email ? { account: flow.email } : {}),
      ...(flow.phase === 'choose-project' ? { projects: flow.projects.map(project => ({ ...project })) } : {}),
    } : { phase: 'idle', progress: 0 };
  }

  function show(current) {
    if (current?.window && !current.window.isDestroyed()) {
      current.window.show();
      current.window.focus();
    }
  }

  // Lay the console out at its desktop size whatever the screen, display
  // scaling or window size is. Sign-in pages are responsive and left alone.
  function fitLayout(current) {
    const window = current.window;
    if (!window || window.isDestroyed() || !window.getContentSize) return;
    const contents = window.webContents;
    const [width, height] = window.getContentSize();
    current.fittedSize = String([width, height]);
    if (isSignInOrigin(originOf(contents.getURL())) || (width >= LAYOUT.width && height >= LAYOUT.height)) {
      contents.disableDeviceEmulation?.();
      return;
    }
    const scale = Math.min(1, width / LAYOUT.width);
    const viewSize = { width: LAYOUT.width, height: Math.max(LAYOUT.height, Math.round(height / scale)) };
    contents.enableDeviceEmulation?.({
      screenPosition: 'desktop', screenSize: viewSize, viewPosition: { x: 0, y: 0 },
      deviceScaleFactor: 0, viewSize, scale,
    });
  }

  // The wizard cannot get past this step on its own (an unfamiliar Google page,
  // a choice only the user can make). Never give up on it: show the window, let
  // the user do that one step, and keep scanning so setup carries on after it.
  function assist(current, step) {
    if (current !== flow || !current.window || current.window.isDestroyed()) return;
    current.assistStep = step;
    current.assistProgress = current.progress;
    // Raise the window once, not on every scan while the user is working in it.
    if (current.phase === 'assist') return;
    note('phase', 'assist step=' + step);
    current.phase = 'assist';
    show(current);
  }

  function progressFor(attempts) {
    const apis = ['gmail', 'drive', 'sheets', 'docs', 'calendar'].filter(service => attempts.has('google-' + service + '-api-ready')).length;
    if (attempts.has('google-production-audience-ready') || attempts.has('google-internal-audience-ready')
      || [...attempts].some(key => key.startsWith('google-test-user-ready:'))) return 88;
    if (attempts.has('google-open-overview')) return 68;
    return 8 + (apis * 12);
  }

  async function scan(current) {
    if (current !== flow || current.scanning || !current.window || current.window.isDestroyed()) return;
    // Waiting on the user's project choice: the console stays where it is.
    if (current.phase === 'choose-project') return;
    if (current.shared && String(current.window.getContentSize?.()) !== current.fittedSize) fitLayout(current);
    // Time the user spends signing in or finishing a step does not count.
    if (['sign-in', 'terms', 'assist'].includes(current.phase)) current.deadline = Date.now() + DEADLINE;
    else if (Date.now() > current.deadline) return assist(current, 'deadline');
    if ((current.notBefore ?? 0) > Date.now()) return;
    const contents = current.window.webContents;
    const origin = originOf(contents.getURL());
    if (isSignInOrigin(origin)) {
      if (current.phase !== 'sign-in') {
        current.phase = 'sign-in';
        note('phase', 'sign-in origin=' + origin.replace(/^https:\/\//, ''));
        show(current);
      }
      return;
    }
    if (!pageOriginAllowed(contents.getURL(), capture) || contents.isLoadingMainFrame?.()) return;
    current.scanning = true;
    try {
      // Only the fixed, reviewed console scanner can access a credential display.
      // No page, secret, or JavaScript enters renderer state or a provider turn.
      const raw = await contents.executeJavaScript(captureExpression('google', [...current.attempts], {
        personalGoogle: true,
        autoCreate: true,
        credentialsReady: Boolean(current.values.GOOGLE_CLIENT_ID && current.values.GOOGLE_CLIENT_SECRET),
        savedClient: current.savedClient,
        knownProjectId: createdProjectId,
        // The Connect button states that connecting accepts Google's API
        // Services User Data Policy, so the wizard may tick it.
        dataPolicyAccepted: true,
        knownValues: {
          GOOGLE_CLIENT_ID: current.values.GOOGLE_CLIENT_ID,
          ALLOWED_SIGN_IN: current.values.ALLOWED_SIGN_IN,
        },
      }), true);
      if (current !== flow || !current.window) return;
      // Trace only the scanner's step label, never page text, URLs, values, or action arguments.
      if (typeof raw?.status === 'string' && /^[a-z-]{1,64}$/.test(raw.status) && raw.status !== current.lastTraceStep) {
        current.lastTraceStep = raw.status;
        note('step', `${raw.status} progress=${current.progress}`);
        if (traceSetup) console.info('[google-account-setup]', current.progress, raw.status);
      }
      const values = sanitizeCapturedValues(raw?.values, capture);
      // A page reload after a client was captured must not swap the identity of
      // the resulting authorization to another Google account.
      if (current.values.ALLOWED_SIGN_IN && values.ALLOWED_SIGN_IN
        && current.values.ALLOWED_SIGN_IN !== values.ALLOWED_SIGN_IN) {
        return finish(current, 'error', 'account-changed');
      }
      current.values = { ...current.values, ...values };
      if (typeof raw?.actionAttempted === 'string' && raw.actionAttempted.length < 512 && current.attempts.size < 128) {
        current.attempts.add(raw.actionAttempted);
        // The label only: what follows a colon is a project ID or an address.
        note('action', raw.actionAttempted.split(':')[0]);
        if (raw.actionAttempted.startsWith('google-create-project:')) {
          current.notBefore = Date.now() + 8_000;
          const created = raw.actionAttempted.slice('google-create-project:'.length);
          if (PROJECT_ID.test(created)) {
            createdProjectId = created;
            writePendingProject(created);
            if (traceSetup) console.info('[google-account-setup] created-project', created);
          }
        }
        if (raw.actionAttempted.startsWith('google-repin-project:')) current.notBefore = Date.now() + 5_000;
      }
      current.progress = Math.max(current.progress, progressFor(current.attempts));
      const step = typeof raw?.status === 'string' && /^[a-z-]{1,64}$/.test(raw.status) ? raw.status : 'unknown';
      if (step !== current.stallStep || typeof raw?.actionAttempted === 'string') {
        current.stallStep = step;
        current.stallSince = Date.now();
      } else if (!current.assistStep && !STALL_EXEMPT.has(step) && Date.now() - current.stallSince > STALL_LIMIT) {
        return assist(current, step);
      }
      // Real progress means the user's step is done: go back to the background.
      if (current.assistStep && current.progress > current.assistProgress) {
        current.assistStep = undefined;
        current.phase = 'preparing';
        current.window.hide();
      }
      if (raw?.status === 'google-project-limit-no-projects') return finish(current, 'error', 'project-limit');
      if (raw?.status === 'google-project-choice-required') {
        const projects = projectChoices(raw.projects);
        if (!projects.length) return finish(current, 'error', 'project-limit');
        current.projects = projects;
        current.assistStep = undefined;
        note('phase', `choose-project count=${projects.length}`);
        current.phase = 'choose-project';
        current.window.hide();
        return;
      }
      if (raw?.status === 'google-account-needs-terms') {
        if (current.phase !== 'terms') {
          note('phase', 'terms');
          current.phase = 'terms';
          show(current);
        }
        return;
      }
      if (raw?.status === 'completed') {
        const { GOOGLE_CLIENT_ID: clientId, GOOGLE_CLIENT_SECRET: clientSecret } = current.values;
        const hasSavedClient = current.savedClient?.projectId === raw.projectId;
        if (!/^[a-z][a-z0-9-]{4,28}[a-z0-9]$/.test(raw.projectId) || !['internal', 'external-production', 'external-testing'].includes(raw.audience)
          || (!hasSavedClient && (!clientId || !clientSecret))) {
          return finish(current, 'error', 'invalid-setup-result');
        }
        current.phase = 'preparing';
        current.window.hide();
        try {
          // A new client replaces one saved for a project that is gone.
          if (hasSavedClient) await updateAudience({ clientId: current.savedClient.clientId, projectId: raw.projectId, audience: raw.audience });
          else await saveClient({
            clientId, clientSecret, projectId: raw.projectId, audience: raw.audience,
            replaceExisting: current.replaceExistingClient === true || Boolean(current.savedClient),
          });
        } catch (error) {
          note('credential-save-error', String(error?.code ?? error?.name ?? 'unknown'));
          return finish(current, 'error', 'credential-save-failed');
        }
        note('credentials-saved', `audience=${raw.audience} reused=${hasSavedClient}`);
        // The saved client now carries the project ID.
        createdProjectId = '';
        writePendingProject('');
        if (current === flow) {
          current.email = current.values.ALLOWED_SIGN_IN ?? null;
          current.progress = 100;
          finish(current, 'ready');
        }
        return;
      }
      // An organization policy is not something the user can click through.
      if (raw?.status === 'google-account-policy-blocked') return finish(current, 'error', 'unsupported:' + raw.status);
      if ([
        'waiting-for-google-project-choice', 'waiting-for-google-project-parent',
        'waiting-for-google-consent-audience-policy', 'waiting-for-google-oauth-client-choice',
        'waiting-for-google-support-email-choice',
      ].includes(raw?.status)) {
        return assist(current, raw.status);
      }
      if (current.assistStep) {
        // Back from a sign-in check in the middle of the user's step.
        if (current.phase !== 'assist') assist(current, current.assistStep);
      } else if (current.phase !== 'preparing') {
        current.phase = 'preparing';
        current.window.hide();
      }
      if (traceSetup && process.env.CORTEX_GOOGLE_SETUP_TRACE_SHOW === '1'
        && Date.now() - (current.stallSince ?? Date.now()) > 15_000 && !current.traceWindowShown) {
        current.traceWindowShown = true;
        show(current);
      }
    } catch {
      // Console navigation can tear down an in-flight isolated-world scan.
      // Retry those reads, but no replays of recorded mutation actions.
      if (current === flow && current.window && !current.window.isDestroyed()
        && !current.window.webContents.isLoadingMainFrame?.()) {
        current.scanFailures += 1;
        note('scan-failed', `count=${current.scanFailures}`);
        if (current.scanFailures >= 4) assist(current, 'scanner-failed');
      }
    } finally {
      current.scanning = false;
    }
  }

  // Project IDs and display names read from the console. Names are display
  // text only; the ID is what gets pinned, and only one from this list.
  function projectChoices(raw) {
    if (!Array.isArray(raw)) return [];
    const seen = new Set();
    const projects = [];
    for (const item of raw.slice(0, 50)) {
      const id = typeof item?.id === 'string' ? item.id : '';
      if (!PROJECT_ID.test(id) || seen.has(id)) continue;
      seen.add(id);
      const name = typeof item?.name === 'string' ? item.name.replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(0, 80) : '';
      projects.push({ id, name: name || id });
    }
    return projects;
  }

  function chooseProject(event, projectId) {
    assertCaller(event);
    return pinProject(projectId);
  }

  function pinProject(projectId) {
    const current = flow;
    if (current?.phase !== 'choose-project' || !current.window || current.window.isDestroyed()
      || typeof projectId !== 'string' || !current.projects.some(project => project.id === projectId)) {
      throw new Error('google_project_invalid');
    }
    current.attempts.add('google-project-resolved:' + projectId);
    // The user's explicit project choice wins over the client saved by an
    // older attempt, even when it names the same project. Keep the Google
    // browser login, but make the scanner reopen the chosen project's exact
    // client and obtain a currently readable secret instead of short-circuiting
    // through stale local client metadata.
    const discardedSavedClient = Boolean(current.savedClient);
    current.replaceExistingClient = discardedSavedClient;
    current.savedClient = null;
    current.projects = [];
    current.phase = 'preparing';
    current.deadline = Date.now() + DEADLINE;
    current.stallStep = undefined;
    current.assistStep = undefined;
    note('chose-project', `saved-client-discarded=${discardedSavedClient}`);
    if (traceSetup) console.info('[google-account-setup] chose-project');
    void scan(current);
    return status();
  }

  function assertCaller(event) {
    // Other first-party Cortex windows (the Accountant) may drive the same
    // setup flow; their owner validates sender, frame and origin.
    if (isTrustedCaller?.(event)) return;
    const main = getWindow();
    if (!main || main.isDestroyed() || event.sender !== main.webContents || event.senderFrame !== event.sender.mainFrame
      || !originOf(getAppUrl()) || originOf(event.senderFrame?.url) !== originOf(getAppUrl())) {
      throw new Error('google_account_unavailable');
    }
  }

  /**
   * Forget the Google sign-in in the shared browser partition (the setup window
   * and the internal browser consent tab use the same one), so the next connect
   * asks for an account instead of reusing the previous one.
   */
  async function clearGoogleSession() {
    const store = electronSession?.fromPartition?.(partition);
    if (!store) return;
    const cookies = await store.cookies.get({});
    note('session-cleared', `cookies=${cookies.length}`);
    await Promise.all(cookies
      .filter(cookie => GOOGLE_COOKIE_DOMAIN.test(String(cookie.domain || '').replace(/^\./, '')))
      .map(cookie => {
        const host = String(cookie.domain).replace(/^\./, '');
        return store.cookies.remove(`http${cookie.secure ? 's' : ''}://${host}${cookie.path || '/'}`, cookie.name).catch(() => undefined);
      }));
    await store.clearStorageData({
      origins: [...PINNED_GOOGLE_ORIGINS, 'https://www.google.com', 'https://mail.google.com'],
      storages: ['cookies', 'localstorage', 'indexdb', 'serviceworkers', 'cachestorage'],
    }).catch(() => undefined);
  }

  async function start(event) {
    assertCaller(event);
    return begin(false);
  }

  // `shared`: run on a visible Internal Browser tab instead of the private
  // setup window. It is the fallback an agent can start: same scanner, and the
  // user watches and can do any step by hand.
  async function begin(shared) {
    // A finished flow is replaced; one still running is never doubled.
    if (flow?.phase === 'preparing' || (flow?.window && !flow.window.isDestroyed())) {
      if (shared) show(flow);
      return status();
    }
    const current = { shared, phase: 'preparing', progress: 4, attempts: new Set(), values: {}, scanning: false, scanFailures: 0, deadline: Date.now() + DEADLINE };
    flow = current;
    note('start', `platform=${process.platform}-${process.arch} electron=${process.versions.electron}`);
    try {
      current.savedClient = await readClientIdentity();
      note('saved-client', current.savedClient ? `present project=${current.savedClient.projectId ? 'yes' : 'no'}` : 'none');
      if (current.savedClient && !current.savedClient.projectId) {
        finish(current, 'error', 'saved-client-missing-project');
        return status();
      }
    } catch {
      finish(current, 'error', 'credential-read-failed');
      return status();
    }
    // A retry for this device's pinned client keeps the browser login so a
    // transient Console/setup failure does not force password and 2FA again.
    // A first-time connection still starts from an account chooser, and
    // Disconnect explicitly clears the same partition through clear-session.
    // The Internal Browser is the user's own: never sign them out of it.
    if (shared) note('session-kept', 'reason=internal-browser');
    else if (current.savedClient) note('session-kept', 'reason=saved-client');
    else try { await clearGoogleSession(); } catch { /* signing in again is best effort */ }
    let window;
    try {
      window = shared ? await openBrowserPage() : new BrowserWindow({
      // Wide enough that Google Auth Platform shows the client's secrets panel
      // (it collapses below ~1280px) so a reused client can add a secret.
      width: LAYOUT.width,
      height: LAYOUT.height,
      minWidth: 640,
      minHeight: 560,
      title: 'Cortex · Google',
      show: false,
      autoHideMenuBar: true,
      webPreferences: {
        partition,
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true,
        webviewTag: false,
        webSecurity: true,
        // The window is hidden while the wizard works: keep the page's timers
        // and rendering running at full speed there.
        backgroundThrottling: false,
      },
      });
    } catch {
      finish(current, 'error', 'browser-unavailable');
      return status();
    }
    current.window = window;
    const contents = window.webContents;
    // An Internal Browser tab keeps the browser's own popup and navigation
    // rules; the scanner still only ever runs on the console origin.
    if (!shared) {
      window.setMenu?.(null);
      contents.on('will-attach-webview', event => event.preventDefault());
      contents.setWindowOpenHandler(({ url }) => {
        if (isSignInOrigin(originOf(url))) void window.loadURL(url).catch(() => finish(current, 'error', 'sign-in-load-failed'));
        return { action: 'deny' };
      });
    }
    const navigation = (event, url) => {
      if (!isPinnedOrigin(originOf(url))) {
        // Trace the origin only, never the path or query.
        if (traceSetup) console.info('[google-account-setup] rejected-origin', originOf(url) || 'invalid');
        event.preventDefault();
        // A stray link the user clicked while finishing a step is just ignored.
        if (!current.assistStep) finish(current, 'error', 'navigation-rejected');
      }
    };
    if (!shared) {
      contents.on('will-navigate', navigation);
      contents.on('will-redirect', navigation);
    }
    // Origins only, once per change, never a path or query.
    let lastOrigin = '';
    contents.on('did-navigate', (_event, url) => {
      const origin = originOf(url);
      if (origin !== lastOrigin) { lastOrigin = origin; note('navigate', origin.replace(/^https?:\/\//, '') || 'invalid'); }
    });
    contents.on('did-navigate', () => fitLayout(current));
    window.on('resize', () => fitLayout(current));
    window.on('show', () => fitLayout(current));
    contents.on('did-fail-load', (_event, code, _description, _url, isMainFrame) => {
      if (isMainFrame && code !== -3) note('load-failed', `code=${code}`);
    });
    contents.on('render-process-gone', (_event, details) => note('renderer-gone', `reason=${details?.reason ?? 'unknown'}`));
    contents.on('unresponsive', () => note('renderer-unresponsive'));
    window.on('closed', () => {
      if (current.window === window) {
        current.window = null;
        note('window-closed-by-user');
        finish(current, 'error', 'window-closed');
      }
    });
    current.timer = setInterval(() => { void scan(current); }, SCAN_INTERVAL);
    current.timer.unref?.();
    if (shared) show(current);
    void window.loadURL(START_URL).then(() => scan(current)).catch(() => finish(current, 'error', 'console-load-failed'));
    return status();
  }

  ipcMain.handle('google-account-setup:start', start);
  ipcMain.handle('google-account-setup:status', (event) => { assertCaller(event); return status(); });
  ipcMain.handle('google-account-setup:show', (event) => {
    assertCaller(event);
    if (['sign-in', 'terms', 'assist'].includes(flow?.phase)) show(flow);
    return status();
  });
  ipcMain.handle('google-account-setup:choose-project', chooseProject);
  ipcMain.handle('google-account-setup:clear-session', async (event) => {
    assertCaller(event);
    if (flow?.window && !flow.window.isDestroyed()) return status();
    await clearGoogleSession();
    return status();
  });
  ipcMain.handle('google-account-setup:acknowledge', (event) => {
    assertCaller(event);
    if (flow?.phase === 'choose-project') clear(flow);
    if (flow?.phase === 'ready' || flow?.phase === 'error' || flow?.phase === 'choose-project') flow = undefined;
    return status();
  });
  // For the Internal Browser bridge, whose caller is already authenticated.
  // Same flow and same safe status as the renderer sees; no credential values.
  let consentTab;
  async function openConsent(raw) {
    const url = new URL(String(raw ?? ''));
    if (url.origin !== 'https://accounts.google.com' || url.pathname !== '/o/oauth2/v2/auth'
      || url.username || url.password || !openBrowserPage) throw new Error('google_consent_unavailable');
    if (!consentTab || consentTab.isDestroyed()) consentTab = openBrowserPage();
    consentTab.show();
    // The page redirects to the local callback, which can end the first load early.
    void consentTab.loadURL(url.href).catch(() => {});
    return status();
  }
  const agent = {
    openConsent,
    start: () => {
      if (!openBrowserPage) throw new Error('google_setup_unavailable');
      return begin(true);
    },
    status: () => status(),
    chooseProject: (projectId) => pinProject(projectId),
    cancel: () => {
      clear(flow, true);
      flow = undefined;
      return status();
    },
  };
  return { agent, dispose() {
    clear();
    flow = undefined;
    for (const method of ['start', 'status', 'show', 'choose-project', 'clear-session', 'acknowledge']) ipcMain.removeHandler('google-account-setup:' + method);
  } };
}

module.exports = { createGoogleAccountSetup };
