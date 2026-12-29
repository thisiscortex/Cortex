const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const root = path.resolve(__dirname, '..');
const browserMainPath = path.join(root, 'electron', 'internal-browser-main.js');
const workerShimPath = path.join(root, 'electron', 'extension-shims', 'mv3-service-worker-shim.js');
const browserMainSource = fs.readFileSync(browserMainPath, 'utf8');
const workerShimSource = fs.readFileSync(workerShimPath, 'utf8');
const { __browserTestUtils } = require(browserMainPath);

async function main() {
  const workerContext = vm.createContext({
    setTimeout: () => 1,
    clearTimeout: () => {},
  });
  vm.runInContext(`
    globalThis.fetch = function brandedFetch(url) {
      if (this !== globalThis) throw new TypeError('Illegal invocation');
      return 'ok:' + url;
    };
  `, workerContext);
  vm.runInContext(workerShimSource, workerContext);
  assert.equal(
    vm.runInContext(`(() => { const detached = globalThis.fetch; return detached('worker'); })()`, workerContext),
    'ok:worker',
    'the MV3 shim must keep detached WorkerGlobalScope.fetch calls receiver-safe',
  );
  assert.equal(vm.runInContext('globalThis.window === globalThis', workerContext), true);
  assert.equal(vm.runInContext('globalThis.fetch.__cortexWorkerBound', workerContext), true);
  vm.runInContext(workerShimSource, workerContext);
  assert.equal(vm.runInContext('globalThis.fetch.name', workerContext), 'bound brandedFetch', 'repatching must not bind fetch twice');

  const calls = [];
  let resumed = false;
  const fakeDebugger = {
    async sendCommand(method, params, sessionId) {
      calls.push({ method, params, sessionId });
      if (method === 'Runtime.runIfWaitingForDebugger') resumed = true;
      if (method === 'Runtime.evaluate') {
        assert.equal(resumed, true, 'a paused MV3 worker must resume before Runtime.evaluate');
        return { result: { value: { ok: true } } };
      }
      return {};
    },
  };

  await __browserTestUtils.patchExtensionWorkerDebuggerSession(fakeDebugger, 'worker-session');
  assert.deepEqual(calls.map((call) => call.method), [
    'Runtime.enable',
    'Log.enable',
    'Runtime.addBinding',
    'Runtime.addBinding',
    'Runtime.addBinding',
    'Runtime.runIfWaitingForDebugger',
    'Runtime.evaluate',
  ]);
  assert.equal(calls.every((call) => call.sessionId === 'worker-session'), true);

  assert.match(browserMainSource, /Target\.attachedToTarget[\s\S]*registerExtensionServiceWorker\(params\.targetInfo, params\.sessionId\)/,
    'auto-attached service-worker sessions must be reused');
  assert.match(browserMainSource, /Target\.detachedFromTarget[\s\S]*forgetExtensionWorkerSession/,
    'detached service-worker sessions must be evicted');
  assert.match(browserMainSource, /EXTENSION_EVAL_RESULT_BINDING[\s\S]*awaitPromise: false[\s\S]*return settled/,
    'async worker evaluations must settle out-of-band so host bridge callbacks cannot deadlock behind Runtime.evaluate');
  assert.match(workerShimSource, /globalThis\.__cortexMv3BridgeState \|\|[\s\S]*globalThis\.__cortexMv3BridgeState = state/,
    'repeated worker patching must preserve pending bridge calls and action listeners');
  assert.match(browserMainSource, /async function quiesceExtensionRuntimeForReload[\s\S]*closeExtensionOffscreenDocument[\s\S]*stopWorkerForScope[\s\S]*unloadBrowserExtension[\s\S]*await delay\(200\)/,
    'extension replacement must quiesce offscreen, worker, and storage owners before reload');
  assert.match(browserMainSource, /__cortexSwFetchBindingV1[\s\S]*globalThis\.fetch\.bind\(globalThis\)[\s\S]*__cortexWorkerBound/,
    'the source-level MV3 bootstrap must bind fetch before extension bundles capture it');
  assert.match(browserMainSource, /existing\.includes\('__cortexSwPolyfill'\)[\s\S]*prefixes\.join\('\\n'\)/,
    'existing runtime copies must receive missing versioned bootstrap prefixes without replacing extension storage');
  assert.match(browserMainSource, /async function reloadExtension[\s\S]*quiesceExtensionRuntimeForReload\(extensionId, loaded\)[\s\S]*loadBrowserExtension\(dir\)/,
    'runtime-copy reload must use the quiesced extension replacement path');
  assert.match(browserMainSource, /if \(runtime\.popupUrl\)[\s\S]*openExtensionPopup[\s\S]*__cortexDispatchActionClicked/,
    'icon-only extension actions must dispatch onClicked instead of opening a popup');
  assert.match(browserMainSource, /case 'extension-trigger-action':[\s\S]*triggerExtensionAction/,
    'the fixed internal-browser route must expose the same action path used by the toolbar');
  assert.match(browserMainSource, /handleExtensionTabsCreate[\s\S]*createPage\(url,[\s\S]*active: createProperties\.active !== false/,
    'extension-created full-page tabs must land in the Cortex tab model');
  assert.match(browserMainSource, /browserTabs\(\{ extensionId \}\)[\s\S]*matchUrlPattern/,
    'an extension must be able to find and focus its existing own-extension full-page tab');
  assert.match(browserMainSource, /handleExtensionTabsRemove\(extensionId, args\[0\]\)[\s\S]*function handleExtensionTabsRemove\(extensionId, tabIds\)/,
    'extension-owned page removal must preserve the caller identity boundary');

  assert.match(browserMainSource, /action\.default_popup \|\| \(hasActionDeclaration \? manifest\.side_panel\?\.default_path : undefined\)/,
    'a side-panel action without default_popup (MetaMask 13) must open its side panel page as the popup');

  assert.match(browserMainSource, /!globalThis\.chrome\.tabs\.getCurrent\)\{globalThis\.chrome\.tabs\.getCurrent=/,
    'extension pages must have tabs.getCurrent or MetaMask stays on its loading screen');

  assert.match(browserMainSource, /isExtensionProtocolUrl\(url\) \? normalizeWorkspaceOwner\(state\.uiWorkspaceOwner\) : null/,
    'a tab an extension opens must join the session on screen, or it is never shown');

  console.log('browser extension action verification passed');
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
