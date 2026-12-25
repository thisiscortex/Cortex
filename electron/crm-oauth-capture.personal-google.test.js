'use strict';

// Personal Google setup must never depend on the Cloud project list or its
// filter: that UI was where the live wizard stalled ("waiting-for-google-
// project-filter"). These fixtures pin the replacement path.
const test = require('node:test');
const assert = require('node:assert/strict');
const { _scanCrmOauthConsoleForTest: scan } = require('./crm-oauth-capture');

const fakeId = '123456-aabbcc.apps.googleusercontent.com';
const fakeSecret = 'GOCSPX-test-only-abcdefghijkl';

function runStep(href, {
  inputs = [], bodyText = '', attempts = [], knownProjectId = '', savedClient = null,
  secretCopyRow = false, copiedSecret = '', table = null, controls = null, supportList = null,
} = {}) {
  const clicked = [];
  let navigatedUrl = '';
  let clicks = 0;
  const visibleStyle = () => ({ display: 'block', visibility: 'visible', opacity: '1' });
  const ownerDocument = { defaultView: { getComputedStyle: visibleStyle } };
  class FakeInput {
    constructor(label, value) { this.label = label; this._value = value; this.ownerDocument = ownerDocument; this.parentElement = { innerText: '', parentElement: { innerText: '' } }; }
    get value() { return this._value; }
    set value(value) { this._value = value; }
    getBoundingClientRect() { return { width: 300, height: 40 }; }
    getAttribute(name) { return name === 'aria-label' ? this.label : ''; }
    closest() { return null; }
    dispatchEvent() { return true; }
  }
  const inputElements = inputs.map(({ label, value }) => new FakeInput(label, value));
  const createButton = {
    innerText: 'Create', textContent: 'Create', ownerDocument, parentElement: { innerText: 'Create' }, disabled: false,
    getBoundingClientRect: () => ({ width: 90, height: 40 }), getAttribute: () => '', scrollIntoView() {}, focus() {},
    click() { clicks += 1; },
  };
  let secretRow = null;
  const copySecretButton = {
    innerText: '', textContent: '', ownerDocument, disabled: false,
    parentElement: null,
    getBoundingClientRect: () => ({ width: 36, height: 36 }),
    getAttribute: (name) => name === 'aria-label' ? 'Copy client secret' : '',
    scrollIntoView() {}, focus() {},
    click() { clicks += 1; globalThis.window.__cortexCopiedClientSecret = fakeSecret; },
  };
  if (secretCopyRow) {
    secretRow = {
      innerText: 'Client secret Added November 19',
      textContent: 'Client secret Added November 19',
      parentElement: null,
      getBoundingClientRect: () => ({ width: 600, height: 48 }),
      querySelectorAll: () => [copySecretButton],
    };
    copySecretButton.parentElement = secretRow;
  }
  const overlay = { replaceChildren() {}, append() {} };
  const fakeDocument = {
    title: '',
    body: { innerText: bodyText },
    documentElement: { appendChild() {} },
    getElementById: () => overlay,
    createElement: () => ({ style: {}, append() {} }),
    defaultView: { NodeFilter: { SHOW_TEXT: 4 }, getComputedStyle: visibleStyle },
    createTreeWalker: () => {
      const nodes = bodyText ? [{ nodeValue: bodyText, parentElement: { closest: () => null } }] : [];
      let index = -1;
      return { get currentNode() { return nodes[index]; }, nextNode() { index += 1; return index < nodes.length; } };
    },
    querySelectorAll: (selector) => {
      if (selector === 'iframe') return [];
      if (supportList && selector.startsWith('.cdk-overlay-container *')) return supportList.rows;
      if (supportList && selector.startsWith('.cdk-overlay-container,')) return [supportList.box];
      if (selector === 'input, textarea' || selector === 'input') return inputElements;
      if (selector.startsWith('button, a,')) return controls ?? (secretCopyRow ? [createButton, copySecretButton] : [createButton]);
      if (selector === 'tr, [role="row"], div, section') return secretRow ? [secretRow] : [];
      if (selector === 'tr, [role="row"]') return table ? tableRows(table, ownerDocument) : [];
      if (selector.startsWith('tr button[aria-expanded="false"]')) return table?.collapsed ?? [];
      return [];
    },
  };
  const previous = {
    document: globalThis.document, window: globalThis.window,
    HTMLInputElement: globalThis.HTMLInputElement, HTMLTextAreaElement: globalThis.HTMLTextAreaElement, Event: globalThis.Event,
  };
  globalThis.document = fakeDocument;
  globalThis.window = {
    location: { href, assign(target) { navigatedUrl = target; } },
    getComputedStyle: visibleStyle,
    setTimeout(callback) { callback(); return 1; },
    ...(copiedSecret ? { __cortexCopiedClientSecret: copiedSecret } : {}),
  };
  globalThis.HTMLInputElement = FakeInput;
  globalThis.HTMLTextAreaElement = class extends FakeInput {};
  globalThis.Event = class { constructor(type) { this.type = type; } };
  try {
    const result = scan('google', attempts, { personalGoogle: true, autoCreate: true, knownProjectId, savedClient, knownValues: {} });
    return { result, navigatedUrl, clicks, clicked };
  } finally {
    Object.assign(globalThis, previous);
  }
}

// A client details page control with its enclosing rows, as the live console
// nests them: control -> secret row (names one secret) -> list of secrets.
function secretPage(secrets, { addDisabled = false, dialog = '' } = {}) {
  const ownerDocument = { defaultView: { getComputedStyle: () => ({ display: 'block', visibility: 'visible', opacity: '1' }) } };
  const clicked = [];
  const control = (text, label, parentElement, id) => ({
    innerText: text, textContent: text, ownerDocument, parentElement, id, disabled: false,
    getBoundingClientRect: () => ({ width: 80, height: 32 }),
    className: 'mdc-button mat-mdc-button-disabled-interactive',
    getAttribute: (name) => name === 'aria-label' ? label : '', scrollIntoView() {}, focus() {},
    click() { clicked.push(id); },
  });
  const list = { innerText: '', textContent: '', parentElement: null };
  const controls = [];
  for (const secret of secrets) {
    const text = `Client secret ****${secret.ending} Creation date ${secret.created} Status ${secret.disabled ? 'Disabled' : 'Enabled'}`;
    const row = { innerText: text, textContent: text, parentElement: list };
    controls.push(control('', 'Delete', row, `delete:${secret.ending}`));
    if (secret.disabled) controls.push(control('Enable', '', row, `enable:${secret.ending}`));
    else controls.push(control('Disable', '', row, `disable:${secret.ending}`));
  }
  list.innerText = secrets.map((secret) => `****${secret.ending}`).join(' ');
  // Live Google: a wrapper element whose inner button carries aria-disabled.
  const add = control('Add secret', '', list, 'add');
  add.querySelector = () => ({ disabled: false, className: addDisabled ? 'mat-mdc-button-disabled' : '', getAttribute: (name) => name === 'aria-disabled' && addDisabled ? 'true' : null });
  controls.push(add);
  // Google also disables the delete (trash) control of an enabled secret.
  for (const control of controls) if (control.id.startsWith('delete:')) {
    const secret = secrets.find((item) => `delete:${item.ending}` === control.id);
    if (!secret.disabled) control.getAttribute = (name) => name === 'aria-disabled' ? 'true' : '';
  }
  if (dialog) {
    const box = { innerText: dialog, textContent: dialog, parentElement: null };
    controls.push(control('Cancel', '', box, 'dialog-cancel'));
    controls.push(control(dialog.startsWith('Delete') ? 'Delete' : 'Disable', '', box, 'dialog-confirm'));
  }
  controls.clicked = clicked;
  return controls;
}

// The Cloud project table as the live console renders it (20/11/2026): a
// leading checkbox column, then Name, ID, Last accessed, Status. The header's
// checkbox cell is a <td>, not a <th>: reading only <th> shifted every column.
function tableRows({ header = ['', 'Name', 'ID', 'Last accessed', 'Status'], rows = [] }, ownerDocument) {
  const element = (text, children = []) => ({
    innerText: text, textContent: text, ownerDocument,
    getBoundingClientRect: () => ({ width: 200, height: 32 }),
    getAttribute: () => '',
    querySelectorAll: (selector) => children.filter((child) => selector.split(',').map((part) => part.trim()).includes(child.tag)),
  });
  const cell = (tag, text) => ({ ...element(text), tag });
  const headerCells = header.map((text, index) => cell(index === 0 && text === '' ? 'td' : 'th', text));
  return [
    element(header.join(' '), headerCells),
    ...rows.map((row) => element(row.join(' '), ['', ...row].map((text) => cell('td', text)))),
  ];
}

test('an account at its project quota opens its project list instead of stalling on the create form', () => {
  const { result, navigatedUrl, clicks } = runStep('https://console.cloud.google.com/projectcreate?hl=en', {
    bodyText: "Increase Project Limit You've reached your project limit. Request increase Cancel",
  });
  assert.equal(result.actionAttempted, 'google-project-limit');
  assert.equal(navigatedUrl, 'https://console.cloud.google.com/cloud-resource-manager?hl=en');
  assert.equal(clicks, 0);
});

test('the project list offers only real, live project IDs once it has settled', () => {
  const href = 'https://console.cloud.google.com/cloud-resource-manager?hl=en';
  const table = { rows: [
    ['No organization', '', 'November 20, 2026', ''],
    ['google-apis-qfxuap', 'omega-monolith-496807-m5', 'November 20, 2026', ''],
    ['demoDriveAPI', 'demodriveapi-1543421868227', 'November 20, 2026', ''],
    ['old <b>thing</b>', 'old-thing-123456', '—', 'Pending deletion'],
    ['example-org', '123456789012', '—', ''],
  ] };
  const settling = runStep(href, { attempts: ['google-project-limit'], table });
  assert.equal(settling.result.actionAttempted, 'google-project-choice-settle:1');
  const attempts = ['google-project-limit', 'google-project-choice-settle:1', 'google-project-choice-settle:2', 'google-project-choice-settle:3'];
  const { result, clicks } = runStep(href, { attempts, table });
  assert.equal(result.status, 'google-project-choice-required');
  assert.deepEqual(result.projects, [
    { id: 'omega-monolith-496807-m5', name: 'google-apis-qfxuap' },
    { id: 'demodriveapi-1543421868227', name: 'demoDriveAPI' },
  ]);
  assert.equal(clicks, 0);
});

test('a project list with no usable project ends with project-limit, and an unrendered table waits', () => {
  const href = 'https://console.cloud.google.com/cloud-resource-manager?hl=en';
  const attempts = ['google-project-limit', 'google-project-choice-settle:1', 'google-project-choice-settle:2', 'google-project-choice-settle:3'];
  const empty = runStep(href, { attempts, table: { rows: [['No organization', '', '', '']] } });
  assert.equal(empty.result.status, 'google-project-limit-no-projects');
  const loading = runStep(href, { attempts: ['google-project-limit'], table: { header: [], rows: [] } });
  assert.equal(loading.result.status, 'waiting-for-google-project-list');
  assert.equal(loading.result.actionAttempted, undefined);
});

test('a chosen project is pinned: setup continues on it instead of creating one', () => {
  const project = 'omega-monolith-496807-m5';
  const { result, navigatedUrl } = runStep('https://console.cloud.google.com/cloud-resource-manager?hl=en', {
    attempts: ['google-project-limit', `google-project-resolved:${project}`],
  });
  assert.equal(result.actionAttempted, 'google-repin-project:1');
  assert.equal(navigatedUrl, `https://console.cloud.google.com/auth/overview?project=${project}&hl=en`);
});

test('a project list with no filter no longer stalls: personal setup goes straight to project creation', () => {
  const { result, navigatedUrl } = runStep('https://console.cloud.google.com/cloud-resource-manager?hl=en', {
    bodyText: 'Manage resources CREATE PROJECT No organization',
  });
  assert.notEqual(result.status, 'waiting-for-google-project-filter');
  assert.equal(result.actionAttempted, 'google-open-project-create');
  assert.match(navigatedUrl, /^https:\/\/console\.cloud\.google\.com\/projectcreate\?hl=en$/);
});

test('projectcreate carrying an unrelated selected project still creates instead of waiting on its identity', () => {
  const { result, clicks } = runStep('https://console.cloud.google.com/projectcreate?project=old-unrelated-project&hl=en', {
    inputs: [{ label: 'Project name', value: 'Cortex Google Cloud' }, { label: 'Organization', value: 'No organization' }],
    bodyText: 'New Project Project ID: cortex-google-cloud-482910 No organization Create',
  });
  assert.equal(result.actionAttempted, 'google-create-project:cortex-google-cloud-482910');
  assert.equal(clicks, 1);
});

test('a random Google-proposed project ID is pinned and created (live form, 19/11/2026)', () => {
  const { result, clicks } = runStep('https://console.cloud.google.com/projectcreate?hl=en', {
    inputs: [{ label: 'Project name', value: 'Cortex Google Cloud' }, { label: 'Organization', value: 'No organization' }],
    bodyText: 'New Project Project name Cortex Google Cloud Project ID: daring-tracer-515210-n2. It cannot be changed later. Edit Organization No organization Create Cancel',
  });
  assert.equal(result.actionAttempted, 'google-create-project:daring-tracer-515210-n2');
  assert.equal(clicks, 1);
});

test('the API overview Google opens after Enable counts as enabled (live run, 19/11/2026)', () => {
  const project = 'daring-tracer-515210-n2';
  const { result } = runStep(`https://console.cloud.google.com/apis/api/gmail.googleapis.com/metrics?project=${project}&hl=en`, {
    attempts: [`google-create-project:${project}`, 'google-gmail-api-open', 'google-gmail-api-enable'],
    bodyText: 'Gmail API Metrics Traffic',
  });
  assert.equal(result.actionAttempted, 'google-gmail-api-ready');
});

test('leaving the library page after opening it reopens it instead of waiting forever', () => {
  const project = 'daring-tracer-515210-n2';
  const { result, navigatedUrl } = runStep(`https://console.cloud.google.com/home/dashboard?project=${project}&hl=en`, {
    attempts: [`google-create-project:${project}`, 'google-gmail-api-open'],
  });
  assert.equal(result.actionAttempted, 'google-gmail-api-reopen:1');
  assert.match(navigatedUrl, /\/apis\/library\/gmail\.googleapis\.com\?project=daring-tracer-515210-n2/);
});

test('a project created earlier in this run is opened directly instead of creating a duplicate', () => {
  const { result, navigatedUrl } = runStep('https://console.cloud.google.com/projectcreate?hl=en', {
    knownProjectId: 'cortex-google-cloud-482910',
  });
  assert.equal(result.actionAttempted, 'google-check-project:cortex-google-cloud-482910');
  assert.equal(navigatedUrl, 'https://console.cloud.google.com/home/dashboard?project=cortex-google-cloud-482910&hl=en');
});

test('a known project that is gone falls back to creation, once', () => {
  const href = 'https://console.cloud.google.com/home/dashboard?project=cortex-google-cloud-482910&hl=en';
  const opened = ['google-check-project:cortex-google-cloud-482910'];
  const missing = runStep(href, { knownProjectId: 'cortex-google-cloud-482910', attempts: opened,
    bodyText: "You don't have permission to view this project" });
  assert.equal(missing.result.actionAttempted, 'google-project-missing:cortex-google-cloud-482910');
  const next = runStep(href, { knownProjectId: 'cortex-google-cloud-482910', attempts: [...opened, missing.result.actionAttempted] });
  assert.equal(next.result.actionAttempted, 'google-open-project-create');
});

test('a known project still loading is given bounded settle scans, then used by its ID', () => {
  const href = 'https://console.cloud.google.com/home/dashboard?project=cortex-google-cloud-482910&hl=en';
  const base = ['google-check-project:cortex-google-cloud-482910'];
  const first = runStep(href, { knownProjectId: 'cortex-google-cloud-482910', attempts: base, bodyText: 'Loading' });
  assert.equal(first.result.actionAttempted, 'google-project-check-settle:1');
  const settled = Array.from({ length: 10 }, (_, index) => `google-project-check-settle:${index + 1}`);
  const last = runStep(href, { knownProjectId: 'cortex-google-cloud-482910', attempts: [...base, ...settled], bodyText: 'Loading' });
  assert.equal(last.result.actionAttempted, 'google-project-resolved:cortex-google-cloud-482910');
});

test('an existing client secret copy control is used even when Google omits the New row label', () => {
  const project = 'daring-tracer-515210-n2';
  const clientPath = '/auth/clients/123456789';
  const attempts = [
    `google-create-project:${project}`,
    'google-gmail-api-ready',
    'google-drive-api-ready',
    'google-sheets-api-ready',
    'google-docs-api-ready',
    'google-calendar-api-ready',
    'google-open-overview',
    'google-production-audience-ready',
    `google-open-existing-client:${clientPath}`,
    'google-add-personal-secret',
  ];
  const copy = runStep(`https://console.cloud.google.com${clientPath}?project=${project}&hl=en`, {
    attempts,
    secretCopyRow: true,
    bodyText: `Desktop app Client ID for Desktop ${fakeId} Client secret Added November 19`,
  });
  assert.equal(copy.result.status, 'copying-google-client-secret');
  assert.equal(copy.result.actionAttempted, 'google-copy-personal-secret:1');
  assert.equal(copy.clicks, 1);

  const captured = runStep(`https://console.cloud.google.com${clientPath}?project=${project}&hl=en`, {
    attempts: [...attempts, copy.result.actionAttempted],
    copiedSecret: fakeSecret,
    bodyText: `Desktop app Client ID for Desktop ${fakeId} Client secret Added November 19`,
  });
  assert.equal(captured.result.status, 'google-client-secret-copied');
  assert.equal(captured.result.values.GOOGLE_CLIENT_SECRET, fakeSecret);
});

const clientPath = '/auth/clients/123456789';
const secretProject = 'daring-tracer-515210-n2';
const secretAttempts = [
  `google-create-project:${secretProject}`, 'google-gmail-api-ready', 'google-drive-api-ready', 'google-sheets-api-ready',
  'google-docs-api-ready', 'google-calendar-api-ready', 'google-open-overview', 'google-production-audience-ready',
  `google-open-existing-client:${clientPath}`, 'google-add-personal-secret',
];
// Before the wizard has added any secret of its own.
const preAdd = secretAttempts.slice(0, -1);
const secretHref = `https://console.cloud.google.com${clientPath}?project=${secretProject}&hl=en`;
const oldSecret = { ending: 'CPQ0', created: 'November 20, 2026, 12:56:04 PM GMT+7' };
const newSecret = { ending: 'l31o', created: 'November 20, 2026, 10:18:27 PM GMT+7' };

function runSecret(attempts, controls) {
  const step = runStep(secretHref, { attempts, bodyText: 'x', controls });
  return { result: step.result, clicked: controls.clicked };
}

test('a client at Google\'s two-secret limit retires its oldest secret, never the newest', () => {
  const step = runSecret(preAdd, secretPage([newSecret, oldSecret], { addDisabled: true }));
  assert.equal(step.result.status, 'disabling-google-old-secret');
  assert.deepEqual(step.clicked, ['disable:CPQ0']);
});

test('the disable and delete dialogs are confirmed, and a disabled secret is deleted before another is added', () => {
  const disable = runSecret(preAdd, secretPage([newSecret, oldSecret], { addDisabled: true, dialog: 'Disable this secret? You are about to disable client secret ****CPQ0' }));
  assert.equal(disable.result.status, 'confirming-google-secret-disable');
  assert.deepEqual(disable.clicked, ['dialog-confirm']);

  const trash = runSecret(preAdd, secretPage([newSecret, { ...oldSecret, disabled: true }], { addDisabled: true }));
  assert.equal(trash.result.status, 'deleting-google-old-secret');
  assert.deepEqual(trash.clicked, ['delete:CPQ0']);

  const confirm = runSecret(preAdd, secretPage([newSecret, { ...oldSecret, disabled: true }], { addDisabled: true, dialog: 'Delete this secret? You are about to delete client secret ****CPQ0' }));
  assert.equal(confirm.result.status, 'confirming-google-secret-delete');
  assert.deepEqual(confirm.clicked, ['dialog-confirm']);
});

test('after the cleanup a new secret is added again, and a client with room is never cleaned', () => {
  const after = runSecret([...secretAttempts, 'google-delete-old-secret:1'], secretPage([newSecret]));
  assert.equal(after.result.status, 'creating-google-client-secret');
  assert.deepEqual(after.clicked, ['add']);

  const room = runSecret([], secretPage([newSecret]));
  assert.equal(room.clicked.some((id) => /^(disable|delete)/.test(id)), false);
});

test('once the wizard has added its own secret it never retires another, so the new secret survives', () => {
  const added = runSecret([...secretAttempts, 'google-delete-old-secret:1', 'google-add-secret-after-cleanup:1'],
    secretPage([oldSecret, newSecret], { addDisabled: true }));
  assert.deepEqual(added.clicked, []);
  assert.equal(added.result.status, 'waiting-for-google-existing-client-secret');
  const twice = runSecret([...secretAttempts, 'google-delete-old-secret:1', 'google-add-secret-after-cleanup:1'],
    secretPage([newSecret, { ...oldSecret, disabled: true }], { addDisabled: true }));
  assert.deepEqual(twice.clicked, []);
});

test('a new secret is read from its copy control label, even though the row only shows its ending', () => {
  const page = secretPage([oldSecret, newSecret]);
  const copy = { ...page[0], innerText: '', textContent: '', id: 'copy:new', getAttribute: (name) => name === 'aria-label' ? `Copy to clipboard: ${fakeSecret}` : '' };
  const step = runSecret([...secretAttempts, 'google-delete-old-secret:1', 'google-add-secret-after-cleanup:1'], Object.assign([...page, copy], { clicked: page.clicked }));
  assert.equal(step.result.status, 'google-client-secret-copied');
  assert.equal(step.result.values.GOOGLE_CLIENT_SECRET, fakeSecret);
  assert.deepEqual(step.clicked, []);
  // A label that merely mentions a secret, and is not a Copy control, is ignored.
  const other = { ...copy, getAttribute: (name) => name === 'aria-label' ? `Reveal ${fakeSecret}` : '' };
  const none = runSecret(preAdd, Object.assign([...secretPage([newSecret]), other], { clicked: [] }));
  assert.notEqual(none.result.status, 'google-client-secret-copied');
});

const savedElsewhere = { clientId: fakeId, projectId: 'omega-monolith-496807-m5' };
const dashboard = (project) => `https://console.cloud.google.com/home/dashboard?project=${project}&hl=en`;

test('a saved project wins over a leftover pending one, so the two can never deadlock', () => {
  const { navigatedUrl } = runStep('https://console.cloud.google.com/projectcreate?hl=en', {
    savedClient: savedElsewhere, knownProjectId: 'utilitarian-bee-518712-g3' });
  assert.equal(navigatedUrl, dashboard('omega-monolith-496807-m5'));
});

test('a saved client whose project is gone is replaced instead of ending setup', () => {
  const created = 'cortex-google-cloud-482910';
  const { result, navigatedUrl } = runStep(dashboard(created), {
    savedClient: savedElsewhere,
    attempts: [`google-project-missing:${savedElsewhere.projectId}`, `google-create-project:${created}`],
  });
  assert.notEqual(result.status, 'waiting-for-google-project-choice');
  assert.match(navigatedUrl, /cortex-google-cloud-482910/);
});

test('with a managed Google Group also offered, the signed-in account is picked as support email', () => {
  const picked = [];
  const base = {
    ownerDocument: { defaultView: { getComputedStyle: () => ({ display: 'block', visibility: 'visible', opacity: '1' }) } },
    getBoundingClientRect: () => ({ width: 200, height: 32 }), scrollIntoView() {}, focus() {}, closest: () => null,
    getAttribute: () => '', matches: () => false, querySelector: () => null,
  };
  const element = (text, extra = {}) => ({ ...base, innerText: text, textContent: text, click() { picked.push(text); }, ...extra });
  const picker = element('User support email', {
    tagName: 'CFC-SELECT', matches: () => true, getAttribute: (name) => name === 'role' ? 'combobox' : '',
  });
  // The group comes first here so that order in the query result cannot decide.
  const supportList = {
    rows: [element('support@example.com'), element('owner@example.com')],
    box: element('owner@example.com\nGoogle Groups managed by you\nsupport@example.com'),
  };
  const project = 'cortex-google-cloud-482910';
  const { result } = runStep(`https://console.cloud.google.com/auth/overview/create?hl=en&project=${project}`, {
    controls: [picker], supportList,
    attempts: [`google-create-project:${project}`, 'google-gmail-api-ready', 'google-drive-api-ready',
      'google-sheets-api-ready', 'google-docs-api-ready', 'google-calendar-api-ready', 'google-open-overview'],
  });
  assert.equal(result.actionAttempted, 'google-select-support-email-row:owner@example.com:1');
  assert.deepEqual(picked, ['owner@example.com']);
  assert.equal(result.values.ALLOWED_SIGN_IN, 'owner@example.com');
});
