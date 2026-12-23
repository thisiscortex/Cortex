'use strict';

const api = window.permissionFlow;
const view = location.hash === '#helper' ? 'helper' : 'main';
const $ = (id) => document.getElementById(id);

const ROWS = [
  { target: 'accessibility', name: 'accessibility', detail: 'accessibilityDetail', glyph: 'ax' },
  { target: 'screen-recording', name: 'screenRecording', detail: 'screenRecordingDetail', glyph: 'screen' },
];

document.body.dataset.view = view;
$(view).hidden = false;

function element(tag, className, text) {
  const node = document.createElement(tag);
  node.className = className;
  if (text) node.textContent = text;
  return node;
}

function row({ target, name, detail, glyph }, { grants, active, text }) {
  if (active === target) return element('div', 'row waiting', text.waiting);
  const node = element('div', 'row');
  const copy = element('div', 'copy');
  copy.append(element('h2', '', text[name]), element('p', '', text[detail]));
  const button = element('button', 'pill', grants[target] ? `✓ ${text.allowed}` : text.allow);
  button.type = 'button';
  button.disabled = grants[target];
  button.addEventListener('click', () => { void api.allow(target); });
  node.append($(`icon-${glyph}`).content.cloneNode(true), copy, button);
  return node;
}

let rendered = '';

function render(state) {
  if (!state) return;
  // The poll resends the same state every second; redrawing would drop focus.
  const next = JSON.stringify(state);
  if (next === rendered) return;
  rendered = next;

  const { text, grants, active } = state;
  for (const node of document.querySelectorAll('[data-text]')) node.textContent = text[node.dataset.text];
  if (state.settingsIcon) $('settings-icon').src = state.settingsIcon;
  if (state.appIcon) $('app-icon').src = state.appIcon;
  $('app-name').textContent = state.appName;
  $('helper-hint').textContent = active === 'screen-recording' ? text.dragScreenRecording : text.dragAccessibility;
  $('helper-close').title = text.close;
  $('back').title = text.back;
  $('rows').replaceChildren(...ROWS.map((entry) => row(entry, state)));
  // macOS applies a Screen Recording grant only to a freshly started process.
  $('relaunch').hidden = !(state.canRelaunch && active === 'screen-recording');
  $('continue').disabled = !(grants.accessibility && grants['screen-recording']);
}

$('back').addEventListener('click', () => { void api.back(); });
$('helper-close').addEventListener('click', () => { void api.back(); });
$('continue').addEventListener('click', () => { void api.done(); });
$('relaunch-button').addEventListener('click', () => { void api.relaunch(); });
$('chip').addEventListener('dragstart', (event) => {
  event.preventDefault();
  api.drag();
});

api.onState(render);
void api.getState().then(render);
