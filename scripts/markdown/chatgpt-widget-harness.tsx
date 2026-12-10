import React, { createRef } from 'react';
import { createRoot } from 'react-dom/client';
import { flushSync } from 'react-dom';
import { NextIntlClientProvider } from 'next-intl';
import en from '../../messages/en.json';
import MarkdownMessage from '../../components/markdown/MarkdownMessage';
import { WebArtifactBoundary } from '../../components/web-artifacts/WebArtifactContext';
import SideChatResizeHandle from '../../components/web-conversations/SideChatResizeHandle';
import { CopyMessageButton } from '../../components/chat/primitives/CopyMessageButton';
import MessageHtmlArtifact from '../../components/web-artifacts/LatestHtmlArtifact';

const host = document.createElement('main');
host.style.cssText = 'margin:0 auto;width:780px;max-width:100%;color:var(--cortex-text)';
document.body.style.margin = '0';
host.style.position = 'relative';
host.style.height = '800px';
document.body.append(host);
const root = createRoot(host);
const popupRef = createRef<HTMLDivElement>();
const wait = (ms = 20) => new Promise(resolve => setTimeout(resolve, ms));
const assert = (ok: unknown, message: string) => { if (!ok) throw new Error(message); };
const widgets = ['A', 'B'].map(name => ({
  identity: `qa:${name}`, marker: `\uE200chatgpt-widget:qa:${name}\uE201`, title: `Counter ${name}`,
  html: `<!doctype html><html><head><meta name="viewport" content="width=device-width,initial-scale=1"><style>body{margin:0}main{height:140px;background:lightblue}button{padding:8px}</style></head><body><main><output>0</output><button>+</button></main><script>let isolated=false;try{void parent.document.body}catch{isolated=true}const output=document.querySelector('output');document.querySelector('button').onclick=()=>output.textContent=Number(output.textContent)+1;document.querySelector('button').click();parent.postMessage({qa:'${name}',isolated,count:output.textContent,native:typeof window.claudeSessions},'*')</script></body></html>`,
}));
const artifact = { identity: 'qa', widgets };
const text = `## Idea A\n\nProse A\n\n${widgets[0].marker}\n\n## Idea B\n\nProse B\n\n${widgets[1].marker}`;
let copiedText = '';
(window as any).claudeSessions = { clipboard: { writeText: (value: string) => { copiedText = value; } } };
const seen = new Map<string, { isolated: boolean; count: string; native: string }>();
window.addEventListener('message', event => {
  if (event.origin === 'null' && [...host.querySelectorAll('iframe')].some(frame => frame.contentWindow === event.source)
    && ['A', 'B'].includes(event.data?.qa)) seen.set(event.data.qa, event.data);
});
function mount(owner: string, variant: 'assistant' | 'user' = 'assistant') {
  flushSync(() => root.render(<NextIntlClientProvider locale="en" messages={en} timeZone="UTC">
    <div className="web-chat-popup" ref={popupRef}><SideChatResizeHandle popupRef={popupRef} /><div className="web-chat-popup-body"><div className="msg assistant"><div className="msg-inner"><div className="bubble"><div className="assistant-turn-final">
    <WebArtifactBoundary owner={owner} inlineWidgets={widgets} onOpenUrl={() => {}}>
      <MarkdownMessage text={text} variant={variant} /><MessageHtmlArtifact artifact={artifact} />
    </WebArtifactBoundary>
    </div></div></div></div></div><div className="web-chat-popup-composer">Composer</div></div>
  </NextIntlClientProvider>));
}
async function verify() {
  mount('chatgpt:qa');
  const deadline = Date.now() + 10000;
  while ((seen.size !== 2 || [...host.querySelectorAll('iframe')].some(frame => Math.abs(frame.getBoundingClientRect().height - 140) > 0.5)) && Date.now() < deadline) await wait();
  assert(seen.size === 2 && [...seen.values()].every(value => value.isolated && value.count === '1' && value.native === 'undefined'), 'Widget scripts or opaque-origin/native isolation failed');
  assert([...host.querySelectorAll('h2,section[aria-label]')].map(node => node.tagName === 'H2' ? node.textContent : node.getAttribute('aria-label')).join('|') === 'Idea A|Counter A|Idea B|Counter B', 'Widgets must stay interleaved with prose without duplicate end cards');
  for (const theme of ['dark', 'light']) for (const width of [320, 780]) {
    host.style.width = width + 'px';
    document.documentElement.classList.toggle('theme-light', theme === 'light');
    await wait();
    const frames = [...host.querySelectorAll('iframe')];
    assert(frames.length === 2 && frames.every(frame => frame.getAttribute('sandbox') === 'allow-scripts'), 'Widget iframe sandbox changed');
    assert(frames.every(frame => Math.abs(frame.getBoundingClientRect().height - 140) < 0.5 && frame.getBoundingClientRect().width <= width), `Inline dimensions ${theme}/${width}`);
    const before = frames[0].style.height;
    window.postMessage({ type: 'cortex:web-artifact-size', id: frames[0].src.split('/').at(-1)?.split('?')[0], height: 9000 }, '*');
    await wait();
    assert(frames[0].style.height === before, `Foreign resize message accepted: before=${before}, after=${frames[0].getBoundingClientRect().height}, style=${frames[0].style.height}`);
  }
  host.style.width = '780px';
  await wait();
  const popup = popupRef.current!;
  const handle = host.querySelector<HTMLButtonElement>('button[aria-label="Resize sidechat"]')!;
  const firstFrame = host.querySelector<HTMLIFrameElement>('iframe')!;
  // Synthetic events cannot acquire an OS pointer; real capture is covered by Computer Use.
  const nativeCapture = handle.setPointerCapture;
  handle.setPointerCapture = () => {};
  for (const ending of ['pointerup', 'pointercancel', 'blur']) {
    handle.dispatchEvent(new PointerEvent('pointerdown', { button: 0, buttons: 1, pointerId: 1, bubbles: true }));
    assert(popup.hasAttribute('data-side-chat-resizing'), 'Resize did not start');
    window.dispatchEvent(new Event(ending));
    assert(!popup.hasAttribute('data-side-chat-resizing') && getComputedStyle(firstFrame).pointerEvents === 'auto', `Iframe stayed blocked after ${ending}`);
  }
  handle.dispatchEvent(new PointerEvent('pointerdown', { button: 0, buttons: 1, pointerId: 1, bubbles: true }));
  handle.dispatchEvent(new PointerEvent('lostpointercapture', { bubbles: true }));
  assert(!popup.hasAttribute('data-side-chat-resizing'), 'Lost pointer capture kept resizing');
  popup.setAttribute('data-side-chat-resizing', '');
  assert(getComputedStyle(firstFrame).pointerEvents === 'auto', 'A stale drag attribute blocks an inactive iframe');
  popup.removeAttribute('data-side-chat-resizing');
  handle.setPointerCapture = nativeCapture;
  const beforeWidth = firstFrame.getBoundingClientRect().width;
  const beforeSize = popup.getBoundingClientRect();
  const key = (name: string) => handle.dispatchEvent(new KeyboardEvent('keydown', { key: name, bubbles: true }));
  for (let i = 0; i < 8; i++) key('ArrowLeft');
  key('ArrowUp');
  await wait();
  assert(popup.getBoundingClientRect().width > beforeSize.width && firstFrame.getBoundingClientRect().width > beforeWidth + 100, 'HTML failed to grow with the sidechat');
  assert(host.querySelector('iframe') === firstFrame && seen.get('A')?.count === '1', 'Resize remounted the live HTML');
  assert(Math.abs(popup.getBoundingClientRect().right - beforeSize.right) < 1 && Math.abs(popup.getBoundingClientRect().bottom - beforeSize.bottom) < 1, 'Resize moved the anchored edges');
  for (let i = 0; i < 40; i++) { key('ArrowLeft'); key('ArrowUp'); }
  await wait();
  assert(popup.getBoundingClientRect().width <= host.clientWidth - 28 && popup.getBoundingClientRect().height <= host.clientHeight - 28, 'Maximum size escaped the workspace');
  host.style.width = '320px';
  await wait();
  assert(popup.getBoundingClientRect().width <= 292, 'Resized popup escaped a narrow workspace');
  host.style.width = '780px';
  for (let i = 0; i < 50; i++) { key('ArrowRight'); key('ArrowDown'); }
  await wait();
  assert(popup.getBoundingClientRect().width === 320 && popup.getBoundingClientRect().height === 240, 'Minimum size lost the composer');
  handle.dispatchEvent(new MouseEvent('dblclick', { bubbles: true }));
  await wait();
  assert(!popup.style.width && !popup.style.height && popup.getBoundingClientRect().width === 400, 'Double-click did not reset size');
  assert(host.querySelector('iframe') === firstFrame, 'Reset reloaded the widget');
  for (const [owner, variant] of [['claude:qa', 'assistant'], ['chatgpt:qa', 'user']] as const) {
    mount(owner, variant);
    await wait();
    assert(!host.querySelector('iframe'), `Widgets escaped ChatGPT assistant scope: ${owner}/${variant}`);
  }
  for (const owner of ['chatgpt:qa', 'claude:qa', null]) {
    const copy = <CopyMessageButton text={text} />;
    flushSync(() => root.render(<NextIntlClientProvider locale="en" messages={en} timeZone="UTC">
      {owner ? <WebArtifactBoundary owner={owner} inlineWidgets={widgets} onOpenUrl={() => {}}>{copy}</WebArtifactBoundary> : copy}
    </NextIntlClientProvider>));
    host.querySelector<HTMLButtonElement>('button')!.click();
    await wait();
    assert(copiedText === (owner === 'chatgpt:qa' ? widgets.reduce((value, widget) => value.split(widget.marker).join(''), text) : text), `Clipboard projection changed outside ChatGPT: ${owner}`);
  }
  mount('chatgpt:qa');
  (window as any).__markdownResult = { ok: true, checks: ['interleaved inline widgets', 'real registry and sandbox script execution', 'no parent/native access', 'bounded auto-height and foreign-message rejection', 'dark/light 320/780px', 'other providers and user text stay inert', 'corner resize keyboard sizing, min/max/narrow bounds and anchored edges', 'HTML widens without remounting; double-click reset', 'pointer release/cancel/blur never blocks iframe input', 'copy removes ChatGPT bound markers and preserves CLI/other providers'] };
}
verify().catch(error => { (window as any).__markdownResult = { ok: false, error: String(error.stack || error) }; });
