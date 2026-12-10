import React from 'react';
import { createRoot } from 'react-dom/client';
import { flushSync } from 'react-dom';
import { NextIntlClientProvider } from 'next-intl';
import en from '../../messages/en.json';
import HtmlArtifactPreview from '../../components/web-artifacts/HtmlArtifactPreview';

// Synthetic content in the real ChatGPT carousel DOM shape; no user HTML.
const html = `<!doctype html><html><head><style>
body{margin:0}.viz-carousel section{height:1100px}button{padding:8px}
</style></head><body><main class="viz-carousel" data-active-variant="QA 1">
${Array.from({ length: 6 }, (_, i) => `<section data-variant="QA ${i + 1}" ${i ? 'hidden' : ''}><h1>QA ${i + 1}</h1></section>`).join('')}
<nav class="viz-carousel-controls"><button aria-label="Previous"><i data-lucide="chevron-left"></i></button><details><summary>Choose slide</summary>
${Array.from({ length: 6 }, (_, i) => `<button data-choice="${i}">QA ${i + 1}</button>`).join('')}
</details><button aria-label="Next"><i data-lucide="chevron-right"></i></button></nav></main>
<script>
const root=document.querySelector('.viz-carousel');
const panels=[...root.querySelectorAll('section')];
const select=index=>{panels.forEach((panel,i)=>panel.hidden=i!==index);root.dataset.activeVariant=panels[index].dataset.variant};
document.querySelectorAll('[data-choice]').forEach(button=>button.onclick=()=>select(Number(button.dataset.choice)));
addEventListener('message',async event=>{
 if(!event.data?.qaRun)return;
 const results=[];
 for(let index=0;index<6;index++){
  window.scrollTo(0,500);document.querySelector('[data-choice="'+index+'"]').click();
  await new Promise(requestAnimationFrame);
  results.push({variant:root.dataset.activeVariant,top:root.getBoundingClientRect().top});
 }
 const arrows=[...document.querySelectorAll('[data-lucide]')].map(icon=>getComputedStyle(icon,'::before').content);
 parent.postMessage({type:'cortex:web-artifact-slide',id:location.pathname.split('/').pop()},'*');
 parent.postMessage({qaDone:true,results,arrows},'*');
});
</script></body></html>`;

const host = document.createElement('main');
host.style.cssText = 'height:320px;width:700px;max-width:100%;overflow:auto;position:relative';
document.body.append(host);
const root = createRoot(host);
const wait = (ms = 30) => new Promise(resolve => setTimeout(resolve, ms));
const assert = (ok: unknown, message: string) => { if (!ok) throw new Error(message); };
let result: { results: { variant: string; top: number }[]; arrows: string[] } | undefined;
window.addEventListener('message', event => {
  if (event.source === host.querySelector('iframe')?.contentWindow && event.origin === 'null' && event.data?.qaDone) result = event.data;
});
async function verify() {
  flushSync(() => root.render(<NextIntlClientProvider locale="en" messages={en} timeZone="UTC">
    <div style={{ height: 250 }}>Prose before the widget</div>
    <HtmlArtifactPreview html={html} owner="chatgpt:qa" identity="six-slides" onOpenUrl={() => {}} inline />
  </NextIntlClientProvider>));
  const end = Date.now() + 10000;
  while (!host.querySelector('iframe') || host.querySelector('iframe')?.style.height !== '760px') {
    assert(Date.now() < end, 'Carousel did not mount at the bounded height'); await wait();
  }
  const frame = host.querySelector('iframe')!;
  frame.focus();
  host.scrollTop = 100;
  const id = new URL(frame.src).pathname.split('/').at(-1);
  window.postMessage({ type: 'cortex:web-artifact-slide', id }, '*');
  await wait();
  assert(host.scrollTop === 100, 'Unrelated window could scroll the widget');
  host.scrollTop = 500;
  frame.contentWindow!.postMessage({ qaRun: true }, '*');
  while (!result) { assert(Date.now() < end, 'Carousel test timed out'); await wait(); }
  await wait();
  assert(result.results.length === 6 && result.results.every((item, index) => item.variant === `QA ${index + 1}` && Math.abs(item.top) < 1), 'A slide retained the previous internal scroll position: '+JSON.stringify(result.results));
  assert(result.arrows[0].includes('‹') && result.arrows[1].includes('›'), 'Carousel arrows require the blocked CDN');
  assert(Math.abs(frame.getBoundingClientRect().top - host.getBoundingClientRect().top) < 1, 'Selected slide remained clipped by the outer chat scroller');
  assert(frame.getAttribute('sandbox') === 'allow-scripts', 'Carousel sandbox widened');
  (window as any).__markdownResult = { ok: true, checks: ['all six synthetic slide choices', 'both scroll containers reveal the new slide', 'forged navigation rejected', 'visible arrows without remote scripts', 'sandbox unchanged'] };
}
verify().catch(error => { (window as any).__markdownResult = { ok: false, error: String(error.stack || error) }; });
