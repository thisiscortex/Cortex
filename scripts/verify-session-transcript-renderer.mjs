import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import electronPath from 'electron';

// A verifier launched from packaged Cortex inherits NODE_ENV=production,
// which disables React Profiler callbacks and makes commit-isolation checks
// report zero despite the DOM updating. Restart before Bun resolves React so
// the harness always exercises the development build on every platform.
if (process.env.NODE_ENV !== 'development' && process.env.CORTEX_RENDERER_DEV_ENV !== '1') {
  const child = spawnSync(process.execPath, process.argv.slice(1), {
    stdio: 'inherit',
    env: { ...process.env, NODE_ENV: 'development', CORTEX_RENDERER_DEV_ENV: '1' },
  });
  process.exit(child.status ?? 1);
}

const repositoryRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const selectionReplyOnly = process.argv.includes('--selection-reply-only');
const sessionSideChatOnly = process.argv.includes('--session-side-chat-only');
const headerToolsOnly = process.argv.includes('--header-tools-only');
const visible = process.argv.includes('--visible');
const composerVoiceStopOnly = process.argv.includes('--composer-voice-stop-only');
const composerToolbarOnly = process.argv.includes('--composer-toolbar-only');
const chatPopupOnly = process.argv.includes('--chat-popup-only');
const notificationUiOnly = process.argv.includes('--notification-ui-only');
const brainHistoryOnly = process.argv.includes('--brain-history-only');
const workUiOnly = process.argv.includes('--work-ui-only');
const reattachLiveOnly = process.argv.includes('--reattach-live-only');
const newSessionIsolationOnly = process.argv.includes('--new-session-isolation-only');
const catalogUiOnly = process.argv.includes('--catalog-ui-only');
const pageEtagOnly = process.argv.includes('--page-etag-only');
const runtimePollingOnly = process.argv.includes('--runtime-polling-only');
const sidebarHygieneOnly = process.argv.includes('--sidebar-hygiene-only');
const uiReadsOnly = process.argv.includes('--ui-reads-only');
const catalogConditionalOnly = process.argv.includes('--catalog-conditional-only');
const reducedMotion = process.argv.includes('--reduced-motion');
const loadMoreOnly = process.argv.includes('--load-more-only');
const sendScrollOnly = process.argv.includes('--send-scroll-only');
const navigationScrollOnly = process.argv.includes('--navigation-scroll-only');
const forkLineageOnly = process.argv.includes('--fork-lineage-only');
const rendererQuery = brainHistoryOnly ? { brainHistoryOnly: '1' } : sessionSideChatOnly ? { sessionSideChatOnly: '1' }
  : headerToolsOnly ? { headerToolsOnly: '1' }
  : selectionReplyOnly ? { selectionReplyOnly: '1' }
  : composerVoiceStopOnly ? { composerVoiceStopOnly: '1' }
  : composerToolbarOnly ? { composerToolbarOnly: '1' }
  : sidebarHygieneOnly ? { sidebarHygieneOnly: '1' }
  : uiReadsOnly ? { uiReadsOnly: '1' }
  : catalogConditionalOnly ? { catalogConditionalOnly: '1' }
  : runtimePollingOnly ? { runtimePollingOnly: '1' }
  : pageEtagOnly ? { pageEtagOnly: '1' }
  : catalogUiOnly ? { catalogUiOnly: '1' }
  : workUiOnly ? { workUiOnly: '1' }
  : reattachLiveOnly ? { reattachLiveOnly: '1' }
  : newSessionIsolationOnly ? { newSessionIsolationOnly: '1' }
  : chatPopupOnly ? { chatPopupOnly: '1' }
  : notificationUiOnly ? { notificationUiOnly: '1' }
  : loadMoreOnly ? { loadMoreOnly: '1' }
  : sendScrollOnly ? { sendScrollOnly: '1' }
  : navigationScrollOnly ? { navigationScrollOnly: '1' }
  : forkLineageOnly ? { forkLineageOnly: '1' }
  : {};
if (reducedMotion) rendererQuery.reducedMotion = '1';
const fullMatrix = !Object.keys(rendererQuery).some(key => key.endsWith('Only'));
const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'cortex-transcript-renderer-'));
const rendererPath = path.join(scratch, 'renderer-harness.js');
const htmlPath = path.join(scratch, 'index.html');
const globalStylesheetPath = path.join(scratch, 'globals.css');
const mainPath = path.join(scratch, 'main.cjs');
const resultPath = path.join(scratch, 'result.json');
const userDataPath = path.join(scratch, 'electron-user-data');
const sessionDataPath = path.join(scratch, 'electron-session-data');
// The full Windows matrix is measured above 60s on the baseline runner. Keep
// focused modes at their original bounds so a slow or hung fixture still fails
// promptly instead of inheriting a platform-wide timeout increase.
const rendererTimeoutMs = selectionReplyOnly || sessionSideChatOnly
  ? 35_000
  : process.platform === 'win32' && fullMatrix ? 120_000 : 60_000;
fs.mkdirSync(userDataPath, { recursive: true, mode: 0o700 });
fs.mkdirSync(sessionDataPath, { recursive: true, mode: 0o700 });

try {
  const build = await Bun.build({
    entrypoints: [path.join(repositoryRoot, 'scripts/session-transcripts/renderer-harness.tsx')],
    outdir: scratch,
    target: 'browser',
    format: 'esm',
    define: {
      'process.env.NEXT_PUBLIC_APP_PRODUCT_ID': '"w3i"',
      'process.env.APP_PRODUCT_ID': '"w3i"',
      'process.env.NEXT_PUBLIC_API_URL': '""',
    },
    plugins: [{
      name: 'composer-realtime-fixture',
      setup(builder) {
        if (!composerVoiceStopOnly) return;
        builder.onResolve({ filter: /codex-realtime-client$/ }, args => args.importer === path.join(repositoryRoot, 'components/chat/composer/ChatComposer.tsx')
          ? { path: path.join(repositoryRoot, 'scripts/session-transcripts/composer-realtime-fixture.ts') } : undefined);
      },
    }, {
      name: 'renderer-intl-root',
      setup(builder) {
        const shim = path.join(repositoryRoot, 'scripts/session-transcripts/intl-root.tsx');
        builder.onResolve({ filter: /^react-dom\/client$/ }, (args) => (args.importer === shim ? undefined : { path: shim }));
      },
    }, {
      name: 'renderer-svg-component',
      setup(builder) {
        builder.onLoad({ filter: /\.svg$/ }, () => ({
          contents: "import React from 'react'; export default function RendererSvg(props) { return React.createElement('svg', props); }",
          loader: 'jsx',
        }));
      },
    }],
  });
  assert.equal(build.success, true, build.logs.map(String).join('\n'));
  assert.equal(fs.existsSync(rendererPath), true, 'The mounted renderer bundle was not emitted.');
  const stylesheet = build.outputs.find((output) => output.path.endsWith('.css'));
  assert(stylesheet && fs.existsSync(stylesheet.path), 'The mounted renderer stylesheet was not emitted.');
  const globalStyles = fs.readFileSync(path.join(repositoryRoot, 'app', 'globals.css'), 'utf8')
    .replace(/^@import\s+['"]@xterm\/xterm\/css\/xterm\.css['"];?\s*/m, '');
  fs.writeFileSync(globalStylesheetPath, globalStyles);
  fs.writeFileSync(htmlPath, `<!doctype html><html><head><meta charset="utf-8"><link rel="stylesheet" href="${path.basename(stylesheet.path)}"></head><body>
<script>
globalThis.process = globalThis.process || { env: {} };
globalThis.process.env = globalThis.process.env || {};
window.addEventListener('error', (event) => { window.__sessionTranscriptRendererResult = { ok: false, assertions: [], error: 'renderer error: ' + (event.error && event.error.stack || event.message) }; });
window.addEventListener('unhandledrejection', (event) => { window.__sessionTranscriptRendererResult = { ok: false, assertions: [], error: 'renderer rejection: ' + (event.reason && event.reason.stack || event.reason) }; });
</script>
<script type="module">
window.addEventListener('cortex-fixture-ready', () => { void import('./renderer-harness.js'); }, { once: true });
</script></body></html>`);
  fs.writeFileSync(mainPath, `
const fs = require('node:fs');
const { app, BrowserWindow } = require('electron');
const resultPath = process.env.CORTEX_RENDERER_RESULT_PATH;
const userDataPath = process.env.CORTEX_RENDERER_USER_DATA;
const sessionDataPath = process.env.CORTEX_RENDERER_SESSION_DATA;
if (!userDataPath || !sessionDataPath) throw new Error('Renderer isolation paths are required.');
if (process.env.CORTEX_RENDERER_REDUCED_MOTION === '1') {
  app.commandLine.appendSwitch('force-prefers-reduced-motion', 'reduce');
}
// Electron requires sessionData to be overridden synchronously before ready.
// HOME remains the real user home so macOS path discovery is not corrupted.
// A non-persistent partition plus these owned paths keeps browser profile,
// cookies, cache, and storage out of the user's production Electron profile.
app.setPath('userData', userDataPath);
app.setPath('sessionData', sessionDataPath);
const partition = 'cortex-transcript-renderer-' + process.pid;
app.whenReady().then(async () => {
  const window = new BrowserWindow({ show: process.env.CORTEX_RENDERER_VISIBLE === '1', width: ${headerToolsOnly ? 680 : 900}, height: 700, webPreferences: { contextIsolation: true, sandbox: true, backgroundThrottling: false, offscreen: process.env.CORTEX_RENDERER_VISIBLE !== '1', partition } });
  const logs = [];
  window.webContents.on('console-message', (event) => logs.push(event.message));
  window.webContents.on('render-process-gone', (_event, details) => logs.push('render-process-gone:' + JSON.stringify(details)));
  try {
    // These mounted cases model an active chat. A hidden Windows window has
    // no native focus even after element.focus(), so CSS :focus-within and
    // attention-aware polling otherwise exercise a background chat instead.
    // Emulate browser focus, not product polling or tooltip implementation.
    await window.loadFile(${JSON.stringify(htmlPath)}, { query: ${JSON.stringify(rendererQuery)} });
    window.webContents.debugger.attach('1.3');
    await window.webContents.debugger.sendCommand('Emulation.setFocusEmulationEnabled', { enabled: true });
    const focused = await window.webContents.executeJavaScript('document.hasFocus() && document.visibilityState === "visible"');
    if (!focused) throw new Error('Mounted active-chat fixture must have visible document focus.');
    await window.webContents.executeJavaScript("window.dispatchEvent(new Event('cortex-fixture-ready'))");
  } catch (error) {
    fs.writeFileSync(resultPath, JSON.stringify({ ok: false, assertions: [], error: 'loadFile failed: ' + (error && error.stack || error) }));
    app.quit();
    return;
  }
  const deadline = Date.now() + ${rendererTimeoutMs};
  while (Date.now() < deadline) {
    const result = await window.webContents.executeJavaScript('window.__sessionTranscriptRendererResult || null');
    if (result) {
      fs.writeFileSync(resultPath, JSON.stringify({
        ...result,
        isolation: {
          userData: app.getPath('userData'),
          sessionData: app.getPath('sessionData'),
          home: app.getPath('home'),
          partition,
        },
      }));
      app.quit();
      return;
    }
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
  fs.writeFileSync(resultPath, JSON.stringify({ ok: false, assertions: [], error: 'Timed out waiting for the mounted renderer harness. Logs: ' + logs.join(' | ') }));
  app.quit();
});
`);

  const application = Bun.spawn([electronPath, mainPath], {
    cwd: repositoryRoot,
    env: {
      ...process.env,
      CORTEX_RENDERER_RESULT_PATH: resultPath,
      CORTEX_RENDERER_USER_DATA: userDataPath,
      CORTEX_RENDERER_SESSION_DATA: sessionDataPath,
      CORTEX_RENDERER_VISIBLE: visible ? '1' : '0',
      CORTEX_RENDERER_REDUCED_MOTION: reducedMotion ? '1' : '0',
    },
    stdout: 'pipe',
    stderr: 'pipe',
  });
  try {
    let timeout;
    const exitCode = await Promise.race([
      application.exited,
      new Promise((_, reject) => {
        timeout = setTimeout(() => reject(new Error('Electron renderer verifier process timed out.')), rendererTimeoutMs + 5_000);
      }),
    ]).finally(() => clearTimeout(timeout));
    const stdout = await new Response(application.stdout).text();
    const stderr = await new Response(application.stderr).text();
    assert.equal(exitCode, 0, `${stdout}\n${stderr}`);
    assert.equal(fs.existsSync(resultPath), true, `Electron renderer verifier produced no result.\n${stdout}\n${stderr}`);
    const result = JSON.parse(fs.readFileSync(resultPath, 'utf8'));
    assert.equal(result?.ok, true, result?.error || 'Mounted renderer verification failed without an error.');
    assert.deepEqual(result.isolation, {
      userData: userDataPath,
      sessionData: sessionDataPath,
      home: os.homedir(),
      partition: result.isolation.partition,
    });
    assert.match(result.isolation.partition, /^cortex-transcript-renderer-\d+$/);
    if (headerToolsOnly) {
      assert.deepEqual(result.assertions, [
        'one Session tools trigger groups all actions, preserves nested controls, restores focus and tracks conditional active state',
      ]);
      console.log(JSON.stringify({ headerToolsProof: result.assertions }));
    } else if (sessionSideChatOnly) {
      assert.equal(result.assertions.length, 1);
      assert(result.assertions[0].startsWith('selection Start a side chat:'));
      console.log(JSON.stringify({ sessionSideChatProof: result.assertions }));
    } else if (selectionReplyOnly) {
      assert.equal(result.assertions.length, 1);
      assert(result.assertions[0].startsWith('selection Reply:'));
      console.log(JSON.stringify({ selectionReplyProof: result.assertions }));
    } else if (composerVoiceStopOnly) {
      assert.equal(result.assertions.length, 1);
      console.log(JSON.stringify({ voiceStopProof: result.assertions }));
    } else if (composerToolbarOnly) {
      assert.equal(result.assertions.length, 1);
      console.log(JSON.stringify({ composerProof: result.assertions }));
    } else if (sidebarHygieneOnly) {
      assert.equal(result.assertions.length, 1);
      console.log(JSON.stringify({ sidebarProof: result.assertions }));
    } else if (uiReadsOnly) {
      assert.equal(result.assertions.length, 2);
      assert(result.assertions.some(value => value.startsWith('program polling stops')));
    } else if (catalogConditionalOnly) {
      assert.equal(result.assertions.length, 1);
      assert.match(result.assertions[0], /^catalog conditional proof/);
      console.log(JSON.stringify({ catalogProof: result.assertions }));
    } else if (runtimePollingOnly) {
      assert.equal(result.assertions.length, 4);
      assert(result.assertions.some(value => value.startsWith('Desktop approval action race reconciles 304')));
      assert.match(result.assertions[0], /^shared runtime approval deadline/);
      console.log(JSON.stringify({ runtimeProof: result.assertions }));
    } else if (reattachLiveOnly) {
      assert.deepEqual(result.assertions, [
        'reattached owned Codex turn auto-polls hidden and later worker pages before terminal, preserves Stop/steer, excludes attached polling, and reconciles Stop plus both terminal orders without duplicate final rows',
      ]);
      console.log(JSON.stringify({ reattachProof: result.assertions }));
    } else if (newSessionIsolationOnly) {
      assert.deepEqual(result.assertions, [
        'new-session owner transition atomically isolates base history and live tail, rejects stale generations, and preserves only draft rows through canonical adoption',
      ]);
      console.log(JSON.stringify({ newSessionIsolationProof: result.assertions }));
    } else if (loadMoreOnly) {
      assert.deepEqual(result.assertions, [
        'mounted ChatShell prepend scroll anchor stays within 2 CSS px',
        'one upward gesture starts only one bounded history batch',
        'older history crosses raw pages to an earlier user-turn boundary in one gesture',
      ]);
      console.log(JSON.stringify({ loadMoreProof: result.assertions }));
    } else if (sendScrollOnly) {
      assert.deepEqual(result.assertions, [
        'Enter preserves the viewport through composer collapse, waits for the optimistic user row, then stays pinned through the post-send wait state',
      ]);
      console.log(JSON.stringify({ sendScrollProof: result.assertions }));
    } else if (navigationScrollOnly) {
      assert.deepEqual(result.assertions, [
        'history navigation clears stale gestures and opens cached or same-key sessions at the transcript tail',
      ]);
      console.log(JSON.stringify({ navigationScrollProof: result.assertions }));
    } else if (forkLineageOnly) {
      assert.deepEqual(result.assertions, [
        'mounted fork lineage restores two-level parent links and pages all inherited history with one exact prefix',
      ]);
      console.log(JSON.stringify({ forkLineageProof: result.assertions }));
    } else if (brainHistoryOnly) {
      assert.deepEqual(result.assertions, ['Brain history mounts empty, preserves ordered switches and historical names, follows active tail, reconciles without duplicates, and fits light/dark narrow layouts with 24px avatars']);
      console.log(JSON.stringify({ brainHistoryProof: result.assertions }));
    } else assert.deepEqual(result.assertions, pageEtagOnly ? ['Bridge and Panel: 304 causes zero consumer renders/publications; append reaches both; navigation/send epochs force fresh 200'] : catalogUiOnly ? [
      'catalog per-page deadlines, cold-start allowance, retry recovery, provider isolation and cleanup',
      'mounted catalog makes one head request, keeps required overlays separate, single-flights Load more, and preserves expanded last-good projects',
      'project pin failure reconciles authoritative ranks without losing concurrent page state; optimistic unpin restores activity order',
      'moving a pinned project reorders optimistically, sends one move, ignores unpinned projects and reconciles a failure',
      'generation change invalidates late pages; tokenized target rebase preserves concurrent state and deep retry restores desired depth',
      'session delete fences stale project-page and required-session resolver responses while preserving unrelated rows',
      'catalog generation change drops expanded stale tail immediately and refills requested depth from authoritative rows',
    ] : workUiOnly ? [
      'Claude live work keeps one accessible wait indicator through tool-ending quiet frames and clears it on completion, Stop, error and navigation; thinking boundaries and registry fallback remain intact',
      'reasoning-first live/external/goal turns preserve order, independent tool disclosure and completion reset; 36 locale/theme/scale/width layouts',
    ] : chatPopupOnly ? [
      'local image stays visible across remote transcript replacement',
      'popup lifecycle, tools, attachments, cross-window approvals and project Open with passed',
    ] : notificationUiOnly ? [
      'mounted notification settings preserves one-write volume gestures including outside release and renders safe localized toast labels',
    ] : [
      'local image stays visible across remote transcript replacement',
      'new-session owner transition atomically isolates base history and live tail, rejects stale generations, and preserves only draft rows through canonical adoption',
      'Claude live work keeps one accessible wait indicator through tool-ending quiet frames and clears it on completion, Stop, error and navigation; thinking boundaries and registry fallback remain intact',
      'reasoning-first live/external/goal turns preserve order, independent tool disclosure and completion reset; 36 locale/theme/scale/width layouts',
      'Bridge and Panel: 304 causes zero consumer renders/publications; append reaches both; navigation/send epochs force fresh 200',
      'mounted bridge spans repeated polls without publish, row remount, disclosure loss, or scroll drift; append and rewrite remain live',
      'mounted voice work chip and realtime executor tool event survive Working → exec updates',
      'mounted translated welcome suggestions and voice turns survive changing list counts',
      'mounted web history recovery translates an async action failure without calling a hook in its callback',
      'mounted Load Earlier uses the opaque cursor and preserves chronology',
      'navigation/send epoch aborts stale fetches and mounted unavailable readback publishes only the new session',
      'initial partial provider readback auto-continues and publishes only its complete generation',
      'mounted ChatShell prepend scroll anchor stays within 2 CSS px',
      'one upward gesture starts only one bounded history batch',
      'scrolls inside the follow threshold keep following once settled; wheel and scrollbar scrolls past it release the tail; streaming never cancels a gesture in progress; small downward momentum does not re-pin; reaching the end resumes following',
      'history navigation clears stale gestures and opens cached or same-key sessions at the transcript tail',
      'Cmd/Ctrl+F finds in the open session with folded matching, Enter/Shift+Enter navigation, streamed re-scan and Escape; Cmd/Ctrl+Shift+F stays global; header button toggles it with an OS-specific tooltip; both absent without an open conversation',
      'selection Reply: cross-row/inherited rejection, idle send, steering/refusal, unchanged composer draft, failure retry, session/remount persistence, staged batches, streaming anchor and narrow theme/font layouts',
      'mounted loaded history scrolls continuously without pagination/search controls, preserves copy/export and inherited restrictions, and appends without a click or scroll jump',
      'visible ChatShell preserves transcript text and avoids horizontal overflow across light/dark, three font scales, and 900/600/360px windows',
      'mounted React Profiler isolates 1,000 deltas to one tail commit with zero background/sidebar/completed/composer commits',
      'Enter preserves the viewport through composer collapse, waits for the optimistic user row, then stays pinned through the post-send wait state',
      'mounted 10,000-session sidebar keeps row virtualization and click identity while Working toggles in place',
      'mounted session activity uses one guarded sidebar snapshot and applies the newest focus refresh',
      'mounted catalog makes one head request, keeps required overlays separate, single-flights Load more, and preserves expanded last-good projects',
      'project pin failure reconciles authoritative ranks without losing concurrent page state; optimistic unpin restores activity order',
      'moving a pinned project reorders optimistically, sends one move, ignores unpinned projects and reconciles a failure',
      'generation change invalidates late pages; tokenized target rebase preserves concurrent state and deep retry restores desired depth',
      'session delete fences stale project-page and required-session resolver responses while preserving unrelated rows',
      'catalog generation change drops expanded stale tail immediately and refills requested depth from authoritative rows',
      'mounted fork dialog preserves focus/busy Escape, retry, and theme/font/narrow styles while preparing a cross-provider draft',
      'mounted fork lineage restores two-level parent links and pages all inherited history with one exact prefix',
      'mounted ChatPopupSession discovers idle peer work, recovers replay gaps at latest, clears approval, stops the observed turn, reconciles terminal transcript, and constrains #main layout',
      'native-consent onboarding and Settings recovery; short peer terminal/auth; canonical/live dedup; popup composer fits all font scales',
    ]);
  } finally {
    if (application.exitCode === null) application.kill();
    await application.exited;
  }
  console.log('Session transcript mounted renderer verification passed.');
} finally {
  fs.rmSync(scratch, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
}
