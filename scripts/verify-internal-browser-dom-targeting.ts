import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  clampFocusPoint,
  elementQueryLimit,
  elementRef,
  evaluateBrowserDomOperation,
  parseElementRef,
  waitTimeoutMs,
} from '../electron/internal-browser-dom-targeting';

assert.deepEqual(
  clampFocusPoint({ x: 1100, y: 1050 }, { width: 1240, height: 1180 }),
  { x: 1100, y: 1050 },
  'coordinates inside a tall live browser panel must not be clamped to the old 900px constant',
);
assert.deepEqual(
  clampFocusPoint({ x: 1300, y: 200 }, { width: 1240, height: 1180 }),
  { x: 1240, y: 200 },
  'coordinates must clamp to the live browser panel edge',
);
assert.deepEqual(clampFocusPoint({ x: 10, y: 20 }), { x: 10, y: 20 });
assert.deepEqual(
  clampFocusPoint({ x: Number.NaN, y: 20 }, { width: 800, height: 600 }),
  { x: 0, y: 20 },
);

assert.equal(elementRef(7, 3), 'e7-3');
assert.deepEqual(parseElementRef('e7-3'), { epoch: 7, index: 3 });
for (const invalid of ['', 'e0-1', 'e1--1', 'e1.2-3', 'other']) {
  assert.equal(parseElementRef(invalid), null, `invalid element ref must be rejected: ${invalid}`);
}
assert.equal(elementQueryLimit(undefined), 40);
assert.equal(elementQueryLimit(500), 100);
assert.equal(elementQueryLimit(0), 1);
assert.equal(waitTimeoutMs(undefined), 5000);
assert.equal(waitTimeoutMs(14_000), 10_000);
assert.equal(waitTimeoutMs(-1), 0);

assert.equal(typeof evaluateBrowserDomOperation, 'function');
const root = process.cwd();
const operationSource = fs.readFileSync(path.join(root, 'electron', 'internal-browser-dom-targeting.js'), 'utf8');
for (const anchor of [
  "operation === 'query'",
  "operation === 'resolve'",
  "operation === 'select-option'",
  "operation === 'resolve-pair'",
  "operation === 'wait-check'",
  "attr.name === 'value' && /input|textarea/i.test(element.tagName)",
  'sensitiveName.test(id)',
  "element.scrollIntoView({ block: 'center', inline: 'nearest', behavior: 'instant' })",
  'document.elementFromPoint(point.x, point.y)',
  'redactedOuterHtml(element)',
  "if (inputValue) node.removeAttribute(attr.name)",
  // Harvesting links and list text is what lets a caller enumerate a
  // virtualized feed instead of re-inspecting one coordinate at a time.
  'function absoluteHref(element)',
  "new URL(raw, document.baseURI).toString()",
  'href: absoluteHref(element)',
  'text: clipped(normalized(element.textContent), 600)',
]) {
  assert.ok(operationSource.includes(anchor), `shared DOM evaluator is missing safety/behavior anchor: ${anchor}`);
}

const mainSource = fs.readFileSync(path.join(root, 'electron', 'internal-browser-main.js'), 'utf8');
assert.match(mainSource, /clampFocusPoint\(target\.point, currentViewport\(\)\)/,
  'Electron coordinate actions must clamp against the live panel viewport');
assert.match(mainSource, /case 'type':[\s\S]*actionTarget\(body, \{ legacyFocus: true \}\)/,
  'Electron type dispatch must preserve its focus target');
assert.match(mainSource, /case 'press':[\s\S]*actionTarget\(body, \{ legacyFocus: true \}\)/,
  'Electron press dispatch must preserve its focus target');
assert.match(mainSource, /bumpElementReferenceEpoch\(page\)/,
  'Electron navigation must invalidate element refs');
assert.match(mainSource, /MAX_ELEMENT_REFS_PER_PAGE = 1000/,
  'per-page element ref memory must remain bounded');

assert.equal(fs.existsSync(path.join(root, 'lib', 'internal-browser.ts')), false,
  'the removed headless browser fallback must not return');

// network-body returns a payload far larger than the 2000-character diagnostic
// preview, so it must stay opt-in and must not widen the passive network log.
assert.match(mainSource, /case 'network-body':/,
  'the Electron engine must expose network-body');
assert.match(mainSource, /Network\.getResponseBody[\s\S]{0,400}sanitizeNetworkBody/,
  'network-body must redact the freshly read response body');
assert.doesNotMatch(mainSource, /responseBodyRaw/,
  'full response bodies must never be attached to native network log entries');

const actionsSource = fs.readFileSync(path.join(root, 'lib', 'internal-browser-actions.ts'), 'utf8');
assert.match(actionsSource, /'network-summary', 'network-body'/,
  'network-body must be registered as a diagnostics action');

const routeSource = fs.readFileSync(path.join(root, 'app', 'api', 'internal-browser', 'route.ts'), 'utf8');
const routeValidationIndex = routeSource.indexOf('validateInternalBrowserActionBody(action, body)');
assert.ok(
  routeValidationIndex >= 0
    && routeValidationIndex < routeSource.indexOf('const proxied = await proxyToElectronBrowser', routeValidationIndex),
  'the public route must validate interaction payloads before the Electron proxy',
);
assert.match(routeSource, /Cortex Browser requires the Cortex desktop app\./,
  'web-only requests must fail clearly instead of starting a second browser engine');
assert.doesNotMatch(routeSource, /@\/lib\/internal-browser['"]/,
  'the route must not import the removed fallback engine');

console.log('internal browser DOM targeting verification passed');
