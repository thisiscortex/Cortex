import React from 'react';
import { createRoot } from 'react-dom/client';
import { flushSync } from 'react-dom';
import { NextIntlClientProvider } from 'next-intl';
import en from '../../messages/en.json';
import MarkdownMessage from '../../components/markdown/MarkdownMessage';
const runtimeErrors:string[]=[]; window.addEventListener('error',event=>runtimeErrors.push(String(event.error?.stack||event.message)));
const host = document.createElement('div');
document.body.append(host);
const root = createRoot(host);
const wait = () => new Promise(resolve => setTimeout(resolve,50));
function assert(value: unknown,message: string): asserts value { if (!value) throw new Error(message); }
let registrations = 0;
if (!(window as any).__visualizeRuntime) window.fetch = async () => { registrations++; return new Response(JSON.stringify({id:'a'.repeat(64)}),{headers:{'Content-Type':'application/json'}}); };
const directive = 'visualize{"path":"/project/chart.html","mode":"wide","title":"Chart"}';
const render = (text = directive,streaming=false,variant:'assistant'|'user'='assistant') => flushSync(() => root.render(<NextIntlClientProvider locale="en" messages={en} timeZone="UTC"><MarkdownMessage identity="fixture-message" text={text} streaming={streaming} variant={variant}/></NextIntlClientProvider>));
async function run() {
  render(directive,true); await wait();
  assert(host.querySelector('[role="status"]'),'streaming directive needs skeleton');
  assert(!host.querySelector('iframe') && registrations===0,'streaming cannot register or mount frame');
  render(); await wait(); await wait();
  const frame = host.querySelector('iframe');
  assert(frame,'custom remark hName must mount frame');
  assert(frame.getAttribute('sandbox')==='allow-scripts','iframe sandbox widened');
  assert(frame.getAttribute('referrerpolicy')==='no-referrer','iframe referrer leaked');
  assert(frame.title==='Chart','directive title lost');
  // One hover icon opens the assembled page in a browser; the old toolbar is gone.
  const expand = host.querySelector<HTMLButtonElement>('button[aria-label="Open in browser"]');
  assert(expand,'visualization needs the open-in-browser icon');
  assert(!/Open file|Copy path|Reload/.test(host.textContent || ''),'old visualize toolbar buttons must be removed');
  const openBefore = window.open; let opened = '';
  window.open = ((url?: string | URL) => { opened = String(url); return null; }) as typeof window.open;
  try { expand.click(); await wait(); } finally { window.open = openBefore; }
  assert(/\/api\/visualize\/[a-f0-9]{64}\?/.test(opened) && opened.includes('mode=wide') && opened.includes('stateKey='),'icon must open the assembled visualization page: '+opened);
  render(directive+'\n\nFollowing block'); await wait();
  assert(host.querySelector('iframe')===frame,'later block remounted frame');
  render(directive,false,'user'); await wait();
  assert(!host.querySelector('iframe') && host.textContent?.includes('visualize'),'user directives must stay literal');
  render('```text\n'+directive+'\n```'); await wait();
  assert(!host.querySelector('iframe'),'fenced directive rendered');
  render('`'+directive+'`'); await wait();
  assert(!host.querySelector('iframe'),'inline code directive rendered');
  // Codex's real output: the reference wrapped in OpenAI entity markers.
  render('\uE200visualize\uE202{"path":"/private/tmp/cortex-bar-test/three-values.html"}\uE201'); await wait(); await wait();
  assert(host.querySelector('iframe'),'Codex entity-marker directive must mount frame: '+host.innerHTML.slice(0,300));
  render('visualize{invalid}'); await wait();
  assert(host.textContent?.includes('Visualization unavailable'),'invalid directive lacks fallback');
  if (!(window as any).__visualizeRuntime) {
    // A path the server refuses must say why instead of leaving the raw reference.
    const fetchBefore = window.fetch;
    window.fetch = async () => new Response(JSON.stringify({error:'Visualization files must be saved inside your home folder, /var/T or /tmp.'}),{status:400,headers:{'Content-Type':'application/json'}});
    render('visualize{"path":"/etc/rejected.html"}'); await wait(); await wait();
    assert(host.textContent?.includes('Visualization unavailable: Visualization files must be saved inside your home folder'),'rejected path must show the server reason');
    assert(!host.querySelector('iframe'),'rejected path must not mount a frame');
    window.fetch = fetchBefore;
  }
  if ((window as any).__visualizeRuntime) { render(); await wait(); await wait(); const frame=host.querySelector('iframe'); if(frame) { frame.loading='eager'; frame.scrollIntoView(); } await new Promise(resolve=>setTimeout(resolve,1000)); }
  assert(runtimeErrors.length===0,"Unexpected renderer errors: "+runtimeErrors.join("; "));
  return {ok:true,checks:11,registrations,runtimeErrors};
}
run().then(result => { (window as any).__markdownResult=result; }).catch(error => { (window as any).__markdownResult={ok:false,error:String(error.stack||error)}; });
