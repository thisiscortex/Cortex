import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  AGENT_INTERNAL_BROWSER_ACTIONS,
  internalBrowserActionDefinition,
} from '../lib/internal-browser-actions';

/**
 * Verifies how the "open this page in its own window" action is exposed.
 *
 * Moving a browser page out of the workspace dock pops a real OS window, so it
 * is a user gesture from the browser toolbar — an agent holding a browser
 * capability must not be able to make windows appear on the user's desktop.
 *
 * Run: bun scripts/verify-internal-browser-page-window.ts
 */

const definition = internalBrowserActionDefinition('open-page-window');
assert.ok(definition, 'open-page-window must be a known browser action');
assert.equal(definition.group, 'lifecycle');
assert.equal(definition.exposure, 'renderer');
assert.ok(
  !AGENT_INTERNAL_BROWSER_ACTIONS.includes('open-page-window'),
  'open-page-window must stay out of the agent-callable action list',
);
// The renderer button and the Electron controller must agree on the name.
const controllerSource = readFileSync(new URL('../electron/internal-browser-main.js', import.meta.url), 'utf8');
assert.ok(
  controllerSource.includes("case 'open-page-window':"),
  'the Electron browser controller must handle open-page-window',
);
assert.ok(
  controllerSource.includes('setVisualZoomLevelLimits(1, 3)'),
  'every native browser page must enable 100–300% pinch-to-zoom',
);
const toolbarSource = readFileSync(new URL('../components/InternalBrowser.tsx', import.meta.url), 'utf8');
assert.ok(
  toolbarSource.includes("run({ action: 'open-page-window', id: activePage.id })"),
  'the browser toolbar must send open-page-window',
);
assert.ok(!toolbarSource.includes('browser-zoom-toolbar'), 'pinch-to-zoom must not consume toolbar space');

// Closing the detached window returns the live page to the dock. The regression
// this guards: an earlier revision closed the page with its window, so the user
// lost the renderer they had been working in (logins, forms, scroll position).
assert.ok(
  controllerSource.includes("pageWindow.on('closed', () => redockDetachedPage(page));"),
  'closing a detached browser window must re-dock its page',
);
assert.ok(
  controllerSource.includes('pageWindow.contentView.addChildView(page.view)'),
  'detaching must keep the same zoom-owning WebContentsView',
);
const redockBody = controllerSource.slice(
  controllerSource.indexOf('function redockDetachedPage(page) {'),
  controllerSource.indexOf('function detachPage(page) {'),
);
assert.ok(redockBody, 'redockDetachedPage must exist');
assert.ok(
  redockBody.includes('applyActiveViewBounds({ promote: true })'),
  're-docking must re-attach the page view as the active dock tab',
);
assert.ok(
  redockBody.includes("send('internal-browser:opened'"),
  're-docking must ask the renderer to reveal the browser dock',
);
assert.ok(
  !redockBody.includes('closePageObject'),
  're-docking must not destroy the page it is handing back',
);

// The dock used to wait for its 1.5s status poll before showing the returned
// page, which read as a hang. It now refreshes on the main process's signal.
assert.ok(
  /onOpened\?\.\(\((?:\w+)?\) =>/.test(toolbarSource)
  && toolbarSource.includes("void refresh({ silent: true }).then(() => updateNativeBounds());"),
  'the browser dock must refresh as soon as a page is handed back to it',
);

// A new tab has no URL yet; the address bar must not keep the previous tab's
// URL, or Go reloads that page into the new tab.
assert.match(
  toolbarSource,
  /if \(snapshot\?\.url\) setAddress\(snapshot\.url\);\n[^\n]*\n[^\n]*\n\s*else if \(snapshot\?\.running\) setAddress\(''\);/,
  'the address bar must clear when the active tab has no URL',
);

// Open and close play the same tween in reverse, so the window is never left
// mid-flight at partial opacity.
assert.ok(
  controllerSource.includes('DETACH_OPEN_ANIMATION_MS')
  && controllerSource.includes('DETACH_CLOSE_ANIMATION_MS')
  && controllerSource.includes('appIsQuitting'),
  'detaching must animate in both directions and step aside while quitting',
);

console.log('internal-browser page window action: OK');
