import React, { type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import { flushSync } from 'react-dom';
import { NextIntlClientProvider } from 'next-intl';
import { Streamdown } from 'streamdown';
import en from '../../messages/en.json';
import vi from '../../messages/vi.json';
import fr from '../../messages/fr.json';
import MarkdownMessage from '../../components/markdown/MarkdownMessage';
import UserMarkdownMessage from '../../components/markdown/UserMarkdownMessage';
import { MarkdownPathContext } from '../../components/markdown/MarkdownPathContext';
import { cortexMarkdownComponents } from '../../components/markdown/cortexComponents';
import { markdownPlugins, markdownRehypePlugins, markdownUrlTransform } from '../../components/markdown/markdownPlugins';
import { MessageRow } from '../../components/chat/composites/MessageRow';
import { ActiveTurnRow } from '../../components/chat/composites/ActiveTurnRow';
import { AssistantTurnRow } from '../../components/chat/composites/MessageRow';
import { useAppStore } from '../../lib/stores/app-store';
import { createReveal } from '../../lib/chat-reveal';
import { benchmarkMessage, markdownFixtures } from '../../packages/chat-markdown/fixtures/messages';
import { NativeViewOcclusionProvider } from '../../components/NativeViewOcclusion';
import { WebArtifactBoundary } from '../../components/web-artifacts/WebArtifactContext';

const host = document.createElement('main');
host.style.cssText = 'width:780px;max-width:100%;margin:20px auto;font:14px/1.65 sans-serif;color:var(--cortex-text)';
document.body.style.cssText = 'margin:0;overflow:auto;background:var(--cortex-bg)';
document.body.append(host);
const root = createRoot(host);
const wait = (ms = 0) => new Promise<void>(resolve => setTimeout(resolve, ms));
function assert(value: unknown, message: string): asserts value { if (!value) throw new Error(message); }
async function until(test: () => unknown, message: string, timeout = 6000) {
  const deadline = performance.now() + timeout;
  while (!test() && performance.now() < deadline) await wait(30);
  assert(test(), message);
}
const locales = { en, vi, fr };
function mount(node: ReactNode, locale: keyof typeof locales = 'en') {
  flushSync(() => root.render(<NextIntlClientProvider locale={locale} messages={locales[locale]} timeZone="UTC">
    <NativeViewOcclusionProvider><MarkdownPathContext.Provider value="/tmp/project">{node}</MarkdownPathContext.Provider></NativeViewOcclusionProvider>
  </NextIntlClientProvider>));
}
function button(label: string) {
  const node = [...host.querySelectorAll('button')].find(n => n.getAttribute('aria-label') === label || n.textContent === label);
  assert(node, `Missing button: ${label}`); return node;
}
function signature(parent: Element) {
  return [...parent.querySelectorAll('h1,h2,h3,h4,h5,h6,p,li,blockquote,th,td,pre,a,input')].map(el => ({
    tag: el.tagName, text: el.textContent?.replace(/\s+/g, ' ').trim(), href: el.getAttribute('href'),
    align: (el as HTMLElement).style.textAlign, checked: el instanceof HTMLInputElement ? el.checked : undefined,
  }));
}
let clipboard = '', revealed = '', preview = '';
(window as any).claudeSessions = {
  clipboard: { writeText: (value: string) => { clipboard = value; } },
  showItemInFolder: (path: string) => { revealed = path; },
  openHtmlPreview: (path: string) => { preview = path; },
};

async function verify() {
  const checks: string[] = [];
  for (const [name, text] of markdownFixtures) {
    mount(<div><section data-candidate><MarkdownMessage text={text} /></section><section data-reference>
      <Streamdown mode="static" parseIncompleteMarkdown={false} components={cortexMarkdownComponents} remarkPlugins={markdownPlugins} rehypePlugins={markdownRehypePlugins} urlTransform={markdownUrlTransform} controls={false}>{text}</Streamdown>
    </section></div>);
    assert(JSON.stringify(signature(host.querySelector('[data-candidate]')!)) === JSON.stringify(signature(host.querySelector('[data-reference]')!)), `Static parser parity: ${name}`);
    for (let i = 1; i < text.length; i += 17) mount(<MarkdownMessage text={text.slice(0, i)} streaming />);
    mount(<MarkdownMessage text={text} streaming={false} />);
    const afterStream = JSON.stringify(signature(host));
    mount(null);
    mount(<MarkdownMessage text={text} />);
    assert(afterStream === JSON.stringify(signature(host)), `Final/history equivalence: ${name}`);
    assert(!host.querySelector('script,iframe,object'), `Unsafe HTML: ${name}`);
  }
  checks.push('fixture prefix replays, semantic full-document parity and final/history equivalence');

  const boxText = '<box>**SIDECHAT BOX INLINE** — Español ✓</box>\n\n<box>\n\n## SIDECHAT BOX MULTILINE\n\n- One\n- Two\n\n| Key | Value |\n|---|---|\n| A | 42 |\n\n<box>SIDECHAT BOX NESTED</box>\n\n</box>\n\nOUTSIDE\n\n```html\n<box>LITERAL CODE</box>\n```';
  const boxView = (text: string, streaming = false) => <WebArtifactBoundary owner="chatgpt:box-qa" onOpenUrl={() => {}}><MarkdownMessage text={text} streaming={streaming} /></WebArtifactBoundary>;
  for (let end = 1; end < boxText.length; end += 7) {
    mount(boxView(boxText.slice(0, end), true));
    assert(!host.querySelector('script,iframe,object'), 'Box prefix enabled HTML');
  }
  for (const theme of ['dark', 'light']) for (const width of [320, 780]) {
    document.documentElement.classList.toggle('theme-light', theme === 'light');
    host.style.width = width + 'px';
    mount(boxView(boxText));
    await wait();
    const boxes = [...host.querySelectorAll<HTMLElement>('.cortex-markdown-box')];
    assert(boxes.length === 3 && boxes[0].querySelector('strong') && boxes[1].querySelector('table'), 'Sidechat boxes lost Markdown or nesting');
    assert(boxes.every(box => getComputedStyle(box).borderTopWidth === '1px' && box.getBoundingClientRect().right <= host.getBoundingClientRect().right + 2), `Box layout ${theme}/${width}`);
    assert(host.querySelector('pre')?.textContent === '<box>LITERAL CODE</box>', 'Box code example was transformed');
  }
  mount(<WebArtifactBoundary owner="chatgpt:box-qa" onOpenUrl={() => {}}><AssistantTurnRow brand="codex" messages={[{ role: 'assistant', text: boxText, phase: 'final_answer' }]} /></WebArtifactBoundary>);
  button('Copy').click(); await wait();
  assert(String(clipboard) === boxText, 'Sidechat copy lost original box markers');
  mount(<MarkdownMessage text={boxText} />);
  assert(!host.querySelector('.cortex-markdown-box') && host.textContent?.includes('<box>'), 'CLI box rendering changed');
  mount(<WebArtifactBoundary owner="claude:box-qa" onOpenUrl={() => {}}><MarkdownMessage text={boxText} /></WebArtifactBoundary>);
  assert(!host.querySelector('.cortex-markdown-box'), 'Box rendering leaked into another sidechat provider');
  document.documentElement.classList.remove('theme-light'); host.style.width = '780px';
  checks.push('minified ChatGPT-sidechat boxes: prefixes, Markdown/nesting, original copy, code isolation, dark/light and narrow/wide layouts; CLI/other providers unchanged');

  mount(<MarkdownMessage text={'First **settled** paragraph.\n\nSecond'} streaming />);
  const stable = host.querySelector('p');
  mount(<MarkdownMessage text={'First **settled** paragraph.\n\nSecond grows with `code'} streaming />);
  assert(host.querySelector('p') === stable, 'Completed block DOM changed during streaming');
  mount(<MarkdownMessage text={'```ts\nconst answer = 42;'} streaming />);
  await wait(80);
  assert(!host.querySelector('[class*="hljs-"]'), 'Open fence highlighted prematurely');
  mount(<MarkdownMessage text={'```ts\nconst answer = 42;\n```'} streaming />);
  await wait(160);
  assert(host.querySelector('[class*="hljs-"]'), 'Closed fence did not highlight');
  button('Copy code').click(); await wait();
  assert(clipboard === 'const answer = 42;', 'Code clipboard includes language or loses text');
  mount(<MarkdownMessage text={'```text\n'+Array.from({length:40}, (_,i)=>`line ${i}`).join('\n')+'\n```'} />);
  assert(host.querySelector('pre')!.scrollHeight > host.querySelector('pre')!.clientHeight, 'Long code did not collapse');
  button('Show more').click(); await wait();
  assert(host.querySelector('pre')!.scrollHeight === host.querySelector('pre')!.clientHeight, 'Code expansion did not reveal all lines');
  checks.push('settled block identity, deferred highlighting, raw code copy and collapse');

  const diagramSource = 'flowchart LR\n  Request --> Render\n  Render --> Safe[Safe SVG]';
  mount(<MarkdownMessage text={`\`\`\`mermaid\n${diagramSource}`} streaming />);
  await wait(80);
  assert(!host.querySelector('[data-markdown-mermaid]'), 'Open Mermaid fence rendered prematurely');
  assert(host.textContent?.includes('Request --> Render'), 'Open Mermaid fence lost readable source');

  mount(<MarkdownMessage text={`\`\`\`mermaid\n${diagramSource}\n\`\`\``} streaming />);
  await until(() => host.querySelector('[data-mermaid-diagram] > svg'), 'Closed Mermaid fence did not render');
  assert(!host.querySelector('script,iframe,object,foreignObject'), 'Mermaid emitted an unsafe element');
  button('Copy code').click(); await wait();
  assert(String(clipboard) === diagramSource, 'Mermaid clipboard altered source');
  assert(host.querySelector('[data-mermaid-theme="dark"]'), 'Mermaid did not record dark theme');
  document.documentElement.classList.add('theme-light');
  await until(() => host.querySelector('[data-mermaid-theme="default"] [data-mermaid-diagram] > svg'), 'Mermaid did not rerender for light theme');
  document.documentElement.classList.remove('theme-light');
  await until(() => host.querySelector('[data-mermaid-theme="dark"] [data-mermaid-diagram] > svg'), 'Mermaid did not rerender for dark theme');

  const fullscreenButton = button('View fullscreen') as HTMLButtonElement;
  fullscreenButton.click();
  await until(() => document.querySelector('[data-mermaid-fullscreen][role="dialog"]'), 'Mermaid fullscreen did not open');
  let fullscreen = document.querySelector<HTMLElement>('[data-mermaid-fullscreen][role="dialog"]')!;
  assert(!host.contains(fullscreen), 'Mermaid fullscreen remained clipped inside the message');
  assert(fullscreen.getAttribute('aria-modal') === 'true', 'Mermaid fullscreen is not modal');
  let viewport = fullscreen.querySelector<HTMLElement>('[data-mermaid-viewport]')!;
  assert(viewport, 'Mermaid fullscreen has no gesture viewport');
  const fullscreenStage = viewport.firstElementChild as HTMLElement | null;
  assert(fullscreenStage, 'Mermaid fullscreen has no padded stage');
  const stageStyle = getComputedStyle(fullscreenStage);
  assert(['paddingTop', 'paddingRight', 'paddingBottom', 'paddingLeft'].every((property) => (
    Number.parseFloat(stageStyle[property as keyof CSSStyleDeclaration] as string) >= 28
  )), 'Mermaid fullscreen stage padding is too small');
  const fullscreenSvg = viewport.querySelector<SVGSVGElement>('[role="img"] > svg')!;
  const initialSvgRect = fullscreenSvg.getBoundingClientRect();
  assert(initialSvgRect.width > 0 && initialSvgRect.height > 0, 'Mermaid fullscreen SVG has no visible size');
  const initialZoom = Number(viewport.dataset.zoom);
  assert(Number.isFinite(initialZoom) && initialZoom > 0, 'Mermaid fullscreen has no numeric zoom state');

  const ordinaryWheel = new WheelEvent('wheel', {
    bubbles: true, cancelable: true, ctrlKey: false, clientX: 320, clientY: 240, deltaY: -40,
  });
  viewport.dispatchEvent(ordinaryWheel); await wait(30);
  assert(!ordinaryWheel.defaultPrevented && Number(viewport.dataset.zoom) === initialZoom, 'Ordinary Mermaid scroll was captured as pinch zoom');

  const pinchWheel = new WheelEvent('wheel', {
    bubbles: true, cancelable: true, ctrlKey: true, clientX: 320, clientY: 240, deltaY: -80,
  });
  viewport.dispatchEvent(pinchWheel);
  await until(() => Number(viewport.dataset.zoom) > initialZoom, 'Mermaid trackpad pinch did not zoom in');
  assert(pinchWheel.defaultPrevented, 'Mermaid trackpad pinch was not captured');
  await wait(100);
  const zoomedSvg = viewport.querySelector<SVGSVGElement>('[role="img"] > svg')!;
  const zoomedSvgRect = zoomedSvg.getBoundingClientRect();
  const zoomedDiagram = zoomedSvg.parentElement!;
  assert(zoomedSvgRect.width > initialSvgRect.width * 1.05 && zoomedSvgRect.height > initialSvgRect.height * 1.05,
    `Mermaid pinch enlarged its background without scaling SVG objects: zoom=${viewport.dataset.zoom}, svg=${initialSvgRect.width}x${initialSvgRect.height}->${zoomedSvgRect.width}x${zoomedSvgRect.height}, wrapper=${zoomedDiagram.getBoundingClientRect().width}x${zoomedDiagram.getBoundingClientRect().height}, style=${zoomedDiagram.getAttribute('style')}, max=${getComputedStyle(zoomedSvg).maxWidth}`);

  const panBefore = { x: Number(viewport.dataset.panX), y: Number(viewport.dataset.panY) };
  viewport.setPointerCapture = () => {};
  viewport.hasPointerCapture = () => false;
  viewport.releasePointerCapture = () => {};
  const pointer = (type: string, clientX: number, clientY: number) => viewport.dispatchEvent(new PointerEvent(type, {
    bubbles: true,
    button: 0,
    buttons: type === 'pointerup' || type === 'pointercancel' ? 0 : 1,
    clientX,
    clientY,
    isPrimary: true,
    pointerId: 17,
    pointerType: 'mouse',
  }));
  pointer('pointerdown', 320, 240);
  pointer('pointermove', 270, 195);
  pointer('pointerup', 270, 195);
  await until(() => Number(viewport.dataset.panX) !== panBefore.x || Number(viewport.dataset.panY) !== panBefore.y, 'Zoomed Mermaid diagram did not drag-pan');

  window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
  await until(() => !document.querySelector('[data-mermaid-fullscreen]'), 'Escape did not close Mermaid fullscreen');
  await until(() => document.activeElement === fullscreenButton, 'Mermaid fullscreen did not restore toolbar focus');

  fullscreenButton.click();
  await until(() => document.querySelector('[data-mermaid-fullscreen]'), 'Mermaid fullscreen did not reopen');
  fullscreen = document.querySelector<HTMLElement>('[data-mermaid-fullscreen]')!;
  fullscreen.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
  await until(() => !document.querySelector('[data-mermaid-fullscreen]'), 'Mermaid fullscreen backdrop did not close');
  checks.push('Mermaid fullscreen portal, Escape/backdrop dismissal, focus restore, trackpad pinch scales SVG objects and drag pan');

  const invalidDiagram = 'flowchart LR\n  A -- broken';
  mount(<MarkdownMessage text={`\`\`\`mermaid\n${invalidDiagram}\n\`\`\``} />);
  await wait(300);
  assert(!host.querySelector('[data-markdown-mermaid]'), 'Invalid Mermaid replaced readable fallback');
  assert(host.querySelector('[data-markdown-code]')?.textContent?.includes('A -- broken'), 'Invalid Mermaid lost source fallback');

  const oversizedDiagram = `flowchart LR\n  A[${'x'.repeat(50_001)}]`;
  mount(<MarkdownMessage text={`\`\`\`mermaid\n${oversizedDiagram}\n\`\`\``} />);
  await wait(80);
  assert(!host.querySelector('[data-markdown-mermaid]'), 'Oversized Mermaid attempted diagram rendering');
  assert(host.querySelector('[data-markdown-code]'), 'Oversized Mermaid lost code fallback');

  const maliciousDiagram = 'flowchart LR\n  A["<script>alert(1)</script>"] --> B["javascript:alert(1)"]';
  mount(<MarkdownMessage text={`\`\`\`mermaid\n${maliciousDiagram}\n\`\`\``} />);
  await until(() => host.querySelector('[data-mermaid-diagram] > svg'), 'Sanitized Mermaid fixture did not render');
  const mermaid = host.querySelector('[data-markdown-mermaid]')!;
  assert(!mermaid.querySelector('script,iframe,object,foreignObject'), 'Mermaid retained unsafe embedded markup');
  assert(![...mermaid.querySelectorAll('*')].some(node => [...node.attributes].some(attribute => /^on/i.test(attribute.name) || /javascript:/i.test(attribute.value))), 'Mermaid retained an executable attribute');

  mount(<MarkdownMessage text={`\`\`\`mermaid\nflowchart LR\n  A --> B\n\`\`\`\n\n\`\`\`mermaid\nflowchart TD\n  C --> D\n\`\`\``} />);
  const multipleDeadline = performance.now() + 12_000;
  while (host.querySelectorAll('[data-mermaid-diagram] > svg').length !== 2 && performance.now() < multipleDeadline) await wait(30);
  assert(host.querySelectorAll('[data-mermaid-diagram] > svg').length === 2,
    `Multiple Mermaid fences did not render independently: diagrams=${host.querySelectorAll('[data-markdown-mermaid]').length}, code=${host.querySelectorAll('[data-markdown-code]').length}`);
  checks.push('Mermaid closed-fence render, theme rerender, streaming fallback, raw copy, invalid/oversize fallback, sanitization and independent renders');

  const table = '| Name | Value |\n|:---|---:|\n| Alpha | 42 |';
  mount(<MarkdownMessage text={table} />);
  button('Copy TSV').click(); await wait();
  assert(String(clipboard).includes('Name\tValue') && String(clipboard).includes('Alpha\t42'), 'TSV clipboard mismatch');
  button('Copy Markdown').click(); await wait();
  assert(String(clipboard).includes('| Name | Value |') && String(clipboard).includes('---:'), 'Markdown table copy lost alignment');
  const pasted = '/review **this**\n'+Array.from({length:30},(_,i)=>`line ${i}`).join('\n');
  mount(<MessageRow brand="claude" msg={{role:'user',text:pasted}} />);
  assert(host.querySelector('.slash-command'), 'User slash command lost');
  assert(!host.textContent!.includes('line 29'), 'Collapsed user content remains mounted');
  button('Show raw').click(); await wait();
  assert(host.textContent!.includes('/review **this**'), 'Raw toggle altered source');
  button('Show more').click(); await wait();
  button('Copy').click(); await wait();
  assert(clipboard === pasted, 'User copy did not retain original markdown');
  button('Show rendered').click(); await wait();
  assert(host.querySelector('strong')?.textContent === 'this', 'Rendered toggle failed');
  checks.push('table Markdown/TSV copy, alignment, user raw/rendered, collapse and raw message copy');

  mount(<MarkdownMessage text={'[Source](src/app.ts:12:4) [HTML](</tmp/my report.html>)\n\n`/tmp/report.docx`'} />);
  const fileLink = host.querySelector('[title="Open /tmp/project/src/app.ts"]') as HTMLButtonElement;
  fileLink.click();
  assert(useAppStore.getState().fileViewerTarget?.path === '/tmp/project/src/app.ts'
    && useAppStore.getState().fileViewerTarget?.line === 12
    && useAppStore.getState().fileViewerTarget?.column === 4, 'Project-relative source location not opened in viewer');
  assert(revealed === '', 'File click unexpectedly revealed in the OS');
  fileLink.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 80, clientY: 100 }));
  assert(useAppStore.getState().fileViewerContext?.target.path === '/tmp/project/src/app.ts', 'File context menu lost its source target');
  useAppStore.getState().setFileViewerTarget(null);
  useAppStore.getState().setFileViewerContext(null);
  const htmlLink = host.querySelector('[title="Preview /tmp/my report.html"]') as HTMLButtonElement;
  assert(htmlLink, 'Combined HTML viewer target missing');
  htmlLink.click();
  assert(useAppStore.getState().fileViewerTarget?.path === '/tmp/my report.html'
    && useAppStore.getState().fileViewerTarget?.preferredView === 'ui', 'HTML path did not open the combined viewer in UI mode');
  assert(preview === '', 'HTML file target bypassed the combined viewer and opened a window directly');
  useAppStore.getState().setFilePreviewHandlers([{ appId:'fixture', title:'Fixture', extensions:['.docx'] }]); await wait();
  assert(host.textContent!.includes('Open preview'), 'Installed preview not reflected inside memoized block');
  useAppStore.getState().setFilePreviewHandlers([]); await wait();
  assert(!host.textContent!.includes('Open preview'), 'Uninstalled preview chip remains');
  checks.push('relative path:line viewer selection and context menu, combined HTML viewer target and live app install/uninstall subscription');

  const liveText = '## Live result\n\n'+table+'\n\n```ts\nconst value = 42;\n```';
  const reveal = createReveal(text => mount(<ActiveTurnRow brand="claude" streaming messages={[{role:'assistant',text}]} />));
  reveal.push(liveText); await reveal.finish();
  assert(host.querySelector('table') && host.querySelector('pre'), 'Live typed turn did not render markdown');
  mount(<AssistantTurnRow brand="claude" messages={[{role:'assistant',text:liveText,phase:'final_answer'}]} />);
  assert(host.querySelector('table') && host.querySelector('pre'), 'Completed typed turn lost markdown');
  const immediate:string[]=[];
  const reduced = createReveal(text=>immediate.push(text), {shouldAnimate:()=>false});
  reduced.push(liveText); await reduced.finish();
  assert(immediate.length === 1 && immediate[0] === liveText, 'Reduced-motion/hidden reveal was not immediate');
  checks.push('real createReveal cadence through ActiveTurnRow and completed AssistantTurnRow; reduced-motion bypass');

  const gallery = '## Markdown in Cortex\n\nA readable **answer**, with lists, tables and code. Español · Français · 日本語.\n\n1. Clear structure\n   - Preserved links and files\n2. Smooth streaming\n\n'+table+'\n\n```typescript\nconst result: number = 42;\nconsole.log(result);\n```\n\n> A quote keeps its own reading rhythm.';
  for (const theme of ['dark','light']) for (const scale of [1,1.08,1.3]) for (const width of [320,780]) for (const locale of ['en','vi','fr'] as const) {
    document.documentElement.classList.toggle('theme-light',theme==='light');
    document.documentElement.style.setProperty('--font-scale',String(scale));
    host.style.width=width+'px';
    mount(<div><AssistantTurnRow brand="claude" messages={[{role:'assistant',text:gallery,phase:'final_answer'}]} /><UserMarkdownMessage text={table} /></div>,locale);
    await wait();
    const right=host.getBoundingClientRect().right;
    assert([...host.querySelectorAll('[data-markdown-code],[data-markdown-table],[data-markdown-mermaid]')].every(el=>el.getBoundingClientRect().right<=right+2), `Overflow ${theme}/${scale}/${width}/${locale}`);
  }
  checks.push('36 locale/theme/scale/width layouts remain within the conversation column');

  document.documentElement.classList.remove('theme-light');
  document.documentElement.style.setProperty('--font-scale','1'); host.style.width='780px';
  mount(null);
  const times:number[]=[];
  const renderTimes:number[]=[];
  const layoutTimes:number[]=[];
  const shifts:number[]=[];
  const observer = new PerformanceObserver(list=>{for(const entry of list.getEntries()) shifts.push((entry as PerformanceEntry & {value:number}).value);});
  observer.observe({type:'layout-shift',buffered:false});
  const benchReveal=createReveal(text=>{
    const start=performance.now();
    mount(<MarkdownMessage text={text} streaming />);
    const renderedAt=performance.now();
    void host.offsetHeight;
    const finishedAt=performance.now();
    times.push(finishedAt-start);
    renderTimes.push(renderedAt-start);
    layoutTimes.push(finishedAt-renderedAt);
  });
  benchReveal.push(benchmarkMessage); await benchReveal.finish();
  mount(<MarkdownMessage text={benchmarkMessage} />); await wait(100);
  observer.disconnect();
  times.sort((a,b)=>a-b);
  renderTimes.sort((a,b)=>a-b); layoutTimes.sort((a,b)=>a-b);
  const benchmark={chars:benchmarkMessage.length,frames:times.length,p50:times[Math.floor(times.length*.5)],p95:times[Math.floor(times.length*.95)],renderP95:renderTimes[Math.floor(renderTimes.length*.95)],layoutP95:layoutTimes[Math.floor(layoutTimes.length*.95)],max:times.at(-1),total:times.reduce((a,b)=>a+b,0),layoutShift:shifts.reduce((a,b)=>a+b,0)};
  assert(benchmark.p95 < 8, `Streaming p95 budget exceeded: ${JSON.stringify(benchmark)}`);
  checks.push('30 KB real-cadence production renderer meets p95 < 8 ms');
  mount(<div><AssistantTurnRow brand="claude" messages={[{role:'assistant',text:gallery,phase:'final_answer'}]} /><MessageRow brand="claude" msg={{role:'user',text:'/review **formatting**\n\n'+table}} /></div>);
  await wait(160);
  (window as any).__markdownResult={ok:true,checks,benchmark};
}
void verify().catch(error=>(window as any).__markdownResult={ok:false,error:String(error.stack||error)});
