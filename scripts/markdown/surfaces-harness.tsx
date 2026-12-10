import React, { Profiler, useState, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import { flushSync } from 'react-dom';
import { NextIntlClientProvider } from 'next-intl';
import en from '../../messages/en.json';
import { ChatShell } from '../../components/chat/ChatShell';
import ChatPopupShell from '../../components/chat-popup/ChatPopupShell';
import { SubagentDrawer } from '../../components/subagents/SubagentDrawer';
import { SubagentCard } from '../../components/subagents/SubagentCard';
import { clearSubagentClientCaches } from '../../components/subagents/cacheControl';
import { NativeViewOcclusionProvider } from '../../components/NativeViewOcclusion';
import { MarkdownPathContext } from '../../components/markdown/MarkdownPathContext';
import { ThinkingDisclosure } from '../../components/chat/composites/TurnActivityDisclosure';
import { ENGINE_KINDS } from '../../lib/engines/types';
import { chatHudSourceForProvider, chatHudAssistantBrandForProvider } from '../../lib/chat-hud';
import { parseChatPopupTarget } from '../../lib/chat-popup';
import type { SubagentRef } from '../../lib/types';
import { useAppStore } from '../../lib/stores/app-store';
import { rich, history, prompt, installSurfaceFixtures } from './surface-fixtures';

const target=parseChatPopupTarget(location.search);
const host=document.createElement('div');host.style.cssText='height:100%;width:100%;min-width:0';document.body.append(host);
const root=createRoot(host);
const api=installSurfaceFixtures();
const wait=(ms=30)=>new Promise(resolve=>setTimeout(resolve,ms));
function check(value:unknown,message:string):asserts value {if(!value)throw new Error(message);}
async function until(test:()=>unknown,description:string) {
  const deadline=performance.now()+6000;
  while(!test()&&performance.now()<deadline)await wait();
  check(test(),description+'; visible: '+host.textContent?.slice(-700));
}
function mount(node:ReactNode) {
  flushSync(()=>root.render(<NextIntlClientProvider locale="en" messages={en} timeZone="UTC"><NativeViewOcclusionProvider><MarkdownPathContext.Provider value="/tmp/markdown-project">{node}</MarkdownPathContext.Provider></NativeViewOcclusionProvider></NextIntlClientProvider>));
}
function DismissibleSubagentDrawer({agent}:{agent:SubagentRef}) {
  const [open,setOpen]=useState(true);
  return open
    ? <div data-chat-hud-shell><div id="main"><SubagentDrawer agent={agent} slug="fixture" sessionId="parent-fixture" onClose={()=>setOpen(false)} /></div></div>
    : <div data-subagent-drawer-dismissed />;
}
function markdown(parent:Element|null,label:string) {
  check(parent,`Missing ${label}`);
  for(const selector of ['h2','strong','em','ul li','table th','table td','pre code'])check(parent.querySelector(selector),`${label} missing ${selector}`);
  check(parent.querySelector<HTMLTableCellElement>('th:last-child')?.style.textAlign==='right',`${label} lost column alignment`);
}
function lastReasoning(){return [...host.querySelectorAll('[data-reasoning-text]')].at(-1)||null;}
async function click(label:string,parent:Element=host) {
  const b=[...parent.querySelectorAll<HTMLButtonElement>('button')].find(node=>node.getAttribute('aria-label')===label||node.textContent===label);
  check(b,'Missing '+label);b.click();await wait();
}
function bounds() {
  const container=host.querySelector('[role="dialog"]')||host;
  const right=container.getBoundingClientRect().right;
  for(const node of container.querySelectorAll('[data-markdown-code],[data-markdown-table],[data-markdown-mermaid]'))check(node.getBoundingClientRect().right<=right+2,'Markdown escaped surface width');
  const probe=document.createElement('span');probe.style.color='var(--cortex-accent-soft)';host.append(probe);
  const accent=getComputedStyle(probe).color;probe.remove();
  for(const node of container.querySelectorAll('[data-markdown] .chat-file-path'))check(getComputedStyle(node).color===accent,'File link lost its theme color');
}
function discloseLastTurn() {const b=[...host.querySelectorAll<HTMLButtonElement>('.turn-activity-toggle')].at(-1);check(b,'Missing completed work disclosure');b.click();}

async function workspaceChecks(checks:string[]) {
  for(const provider of ENGINE_KINDS) {
    const render=(active:boolean)=>mount(<ChatShell title="Agent Markdown" meta="/tmp/markdown-project" source={chatHudSourceForProvider(provider)} provider={provider} assistantBrand={chatHudAssistantBrandForProvider(provider)}
      voiceCwd="/tmp/markdown-project" messages={active?[prompt,...history.slice(1,3),{role:'assistant',text:'',thinking:rich('LIVE_REASONING')+'\n\n**unfinished'}]:history}
      loading={false} error={null} responding={active} conversationKey={`markdown:${provider}`} />);
    render(true);await until(()=>lastReasoning()?.querySelector('strong')?.textContent==='Formatted',provider+' live reasoning');
    markdown(lastReasoning(),provider+' live reasoning');
    check(lastReasoning()?.textContent?.includes('unfinished')&&!lastReasoning()?.textContent?.includes('**unfinished'),provider+' leaked partial reasoning syntax');
    check(host.querySelector('.turn-progress-copy table'),provider+' commentary table missing');
    render(false);await wait();
    markdown(host.querySelector('.assistant-turn-final'),provider+' final');
    check(!host.querySelector('[data-reasoning-text]'),provider+' completed reasoning did not collapse');
    discloseLastTurn();await wait();markdown(lastReasoning(),provider+' reopened reasoning');
  }
  checks.push('all seven agent providers: live reasoning/commentary, completed final and reopened work render Markdown');
  mount(<ThinkingDisclosure text={rich('VOICE_REASONING')+'\n\n**unfinished'} streaming />);
  const thinkingToggle=host.querySelector<HTMLButtonElement>('.thinking-toggle');check(thinkingToggle,'Thinking toggle missing');thinkingToggle.click();
  await wait();markdown(host.querySelector('.thinking-content'),'voice reasoning disclosure');
  check(!host.querySelector('.thinking-content')?.textContent?.includes('**unfinished'),'voice thinking did not repair syntax');
  checks.push('voice reasoning disclosure uses the same streaming Markdown');

  for(const provider of ['claude','codex'] as const) {
    const agent:SubagentRef={id:'child-fixture',provider,name:'child',label:'Child',status:'running'};
    let drawerCommits=0;
    const drawer=()=> <Profiler id={`${provider}-child-drawer`} onRender={()=>{drawerCommits++;}}><SubagentDrawer agent={agent} slug="fixture" sessionId="parent-fixture" onClose={()=>{}} /></Profiler>;
    api.child('thinking');api.resetChildRequests();api.blockChildPage();mount(null);
    mount(drawer());
    await until(()=>api.childRequests().page===1,provider+' child page did not start');
    await wait(50);
    check(api.childRequests().registry===0,provider+' nested registry blocked first transcript paint');
    api.releaseChildPage();
    await until(()=>lastReasoning()?.textContent?.includes('unfinished'),provider+' child reasoning did not load');
    if(provider==='codex'){
      await until(()=>api.childRequests().registry===1,'codex nested registry did not start after transcript paint');
      const tree=host.querySelector<HTMLDetailsElement>('details');check(tree,'codex nested registry tree missing');tree.open=true;
      const nested=[...tree.querySelectorAll<HTMLButtonElement>('button')].find(button=>button.textContent?.includes('Nested'));check(nested,'codex nested child row missing');nested.click();
      await until(()=>Number(api.childRequests().pageByAgent['nested-fixture']||0)>=1,'codex nested child page did not open');
      await until(()=>Number(api.childRequests().registryBySession['nested-fixture']||0)>=1,'codex nested child registry did not open');
      const parentPageCount=Number(api.childRequests().pageByAgent['child-fixture']||0);
      const nestedPageCount=Number(api.childRequests().pageByAgent['nested-fixture']||0);
      const parentRegistryCount=Number(api.childRequests().registryBySession['child-fixture']||0);
      const nestedRegistryCount=Number(api.childRequests().registryBySession['nested-fixture']||0);
      await until(()=>Number(api.childRequests().pageByAgent['nested-fixture']||0)>nestedPageCount
        && Number(api.childRequests().registryBySession['nested-fixture']||0)>nestedRegistryCount,'visible nested child did not poll transcript and registry');
      check(Number(api.childRequests().pageByAgent['child-fixture']||0)===parentPageCount,'hidden parent drawer kept polling');
      check(Number(api.childRequests().registryBySession['child-fixture']||0)===parentRegistryCount,'hidden parent drawer registry kept polling');
      const back=host.querySelectorAll<HTMLButtonElement>('[data-subagent-back]').item(0);check(back,'nested drawer Back control missing');
      back.click();await until(()=>host.querySelectorAll('[role="dialog"]').length===1,'nested drawer did not close');
    }
    else check(api.childRequests().registry===0,'claude unexpectedly requested nested registry');
    markdown(lastReasoning(),provider+' child reasoning');
    check(!lastReasoning()?.textContent?.includes('**unfinished'),provider+' child missing streaming repair');
    api.child('text');
    await until(()=>host.textContent?.includes('CHILD_TEXT'),provider+' child did not poll new text');
    const latest=[...host.querySelectorAll('[data-markdown="assistant"]')].at(-1)!;
    markdown(latest,provider+' child text');
    check(!latest.textContent?.includes('](https://exam')&&!latest.querySelector('a[href="https://exam"]'),provider+' partial child link exposed');
    api.child('done');
    await until(()=>host.textContent?.includes('FINAL'),provider+' child completion did not reconcile');
    check(!host.querySelector('.streaming-dots'),provider+' settled transcript stayed streaming despite activeTurn=false');
    check(!host.querySelector('textarea,[aria-label="Stop generating"]'),'read-only child acquired composer/Stop');
    const commitsBeforeUnchangedPoll=drawerCommits;
    const pagesBeforeUnchangedPoll=api.childRequests().page;
    await until(()=>api.childRequests().page>pagesBeforeUnchangedPoll,provider+' unchanged child did not poll');
    await wait(50);
    check(drawerCommits===commitsBeforeUnchangedPoll,provider+' unchanged revision rerendered the child drawer');
    const search=host.querySelector<HTMLInputElement>('input[type="search"]')!;
    const setter=Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value')!.set!;
    const beforeSearch=api.childRequests().page;
    for(const value of ['his','historic','historical']){setter.call(search,value);search.dispatchEvent(new Event('input',{bubbles:true}));}
    await until(()=>host.textContent?.includes('historical literal'),provider+' child search did not load');
    check(api.childRequests().page===beforeSearch+1,provider+' child search was not debounced to one request');
    check(host.textContent?.includes('literal **unfinished')&&!host.querySelector('.streaming-dots'),'Search results were repaired as a live tail');
    setter.call(search,'');search.dispatchEvent(new Event('input',{bubbles:true}));await until(()=>host.textContent?.includes('FINAL'),'Clearing search did not restore transcript');
    const beforeReopen=api.childRequests().page;
    api.blockChildPage();mount(null);mount(drawer());
    check(host.textContent?.includes('FINAL'),provider+' warm reopen blanked cached transcript');
    await until(()=>api.childRequests().page===beforeReopen+1,provider+' warm reopen did not revalidate');
    api.releaseChildPage();await until(()=>host.textContent?.includes('FINAL'),provider+' warm revalidation did not settle');
    const purgeSearch=host.querySelector<HTMLInputElement>('input[type="search"]')!;
    const beforeLatePurge=api.childRequests().page;
    api.blockChildPage();setter.call(purgeSearch,'purge-race');purgeSearch.dispatchEvent(new Event('input',{bubbles:true}));
    await until(()=>api.childRequests().page===beforeLatePurge+1,provider+' purge-race request did not start');
    clearSubagentClientCaches();
    api.releaseChildPage();await wait(100);
    check(!host.textContent?.includes('historical literal')&&!host.textContent?.includes('FINAL'),provider+' late response restored purged child plaintext');
    const beforePurgedReopen=api.childRequests().page;
    mount(null);mount(drawer());
    check(!host.textContent?.includes('FINAL'),provider+' privacy purge retained cached child plaintext');
    await until(()=>api.childRequests().page===beforePurgedReopen+1,provider+' purged reopen did not request provider data');
    await until(()=>host.textContent?.includes('FINAL'),provider+' purged reopen did not recover from provider data');
    const beforeUnrelatedDeletePurge=api.childRequests().page;
    clearSubagentClientCaches({revalidateMounted:true});
    await until(()=>api.childRequests().page===beforeUnrelatedDeletePurge+1,provider+' unrelated deletion purge did not revalidate mounted drawer');
    await until(()=>host.textContent?.includes('FINAL'),provider+' unrelated deletion purge left mounted drawer blank');
    for(const theme of [false,true])for(const scale of [1,1.3]) {
      document.documentElement.classList.toggle('theme-light',theme);document.documentElement.style.setProperty('--font-scale',String(scale));await wait();bounds();
    }
    document.documentElement.classList.remove('theme-light');document.documentElement.style.setProperty('--font-scale','1');
    mount(<SubagentCard event={{kind:'completed',agentId:agent.id,text:'Child completed'}} agent={{...agent,status:'completed',resultPreview:rich('RESULT_PREVIEW')}} />);
    const summary=host.querySelector('summary');check(summary,'Result preview missing');summary.click();await wait();markdown(host.querySelector('details'),'child result preview');
    host.style.width='320px';bounds();host.style.width='100%';
  }
  checks.push('Claude and Codex child conversations: deferred/nested polling ownership, debounced search, unchanged-revision render stability, SWR/purge, live syntax, completion and read-only controls');
  clearSubagentClientCaches();api.resetChildRequests();api.blockChildPage();
  const remountAgent:SubagentRef={id:'remount-fixture',provider:'codex',name:'remount',label:'Remount',status:'completed'};
  const remountDrawer=()=> <SubagentDrawer agent={remountAgent} slug="fixture" sessionId="remount-parent" onClose={()=>{}} />;
  mount(remountDrawer());await until(()=>api.childRequests().page===1,'remount fixture page did not start');
  mount(null);mount(remountDrawer());await wait(50);
  check(api.childRequests().page===1,'immediate cleanup/remount duplicated the in-flight page request');
  api.releaseChildPage();await until(()=>host.textContent?.includes('FINAL'),'remounted shared request did not settle');
  checks.push('Strict-style cleanup/remount retains one ref-counted in-flight child request');
  const hudAgent:SubagentRef={id:'hud-child-fixture',provider:'codex',name:'hud-child',label:'HUD child',status:'completed'};
  document.documentElement.setAttribute('data-cortex-window','chat-hud');
  try {
    mount(<DismissibleSubagentDrawer agent={hudAgent} />);await wait();
    const close=host.querySelector<HTMLButtonElement>('[data-subagent-close]');
    check(close,'HUD child drawer Close control missing');
    const rect=close.getBoundingClientRect();
    const hit=document.elementFromPoint(rect.left+rect.width/2,rect.top+rect.height/2);
    check(hit,'HUD child drawer Close point had no hit target');
    check(hit===close||close.contains(hit),'HUD child drawer inherited click-through and cannot receive Close');
    hit.dispatchEvent(new MouseEvent('click',{bubbles:true}));
    await until(()=>host.querySelector('[data-subagent-drawer-dismissed]'),'HUD child drawer Close did not dismiss the drawer');
  } finally {
    document.documentElement.removeAttribute('data-cortex-window');
  }
  checks.push('Chat HUD sub-agent drawer opts back into pointer hit-testing and its Close control dismisses the view');
  mount(<ChatShell title="Agent conversation — verified" meta="/tmp/markdown-project" source="local" provider="claude" messages={history} loading={false} error={null} />);await wait();discloseLastTurn();await wait();
}

async function popupChecks(checks:string[]) {
  check(target,'Popup target missing');
  useAppStore.getState().setFilePreviewHandlers([{appId:'stale-fixture',title:'Stale fixture',extensions:['.docx']}]);
  mount(<ChatPopupShell initialTarget={target} />);
  await until(()=>api.filePreviewRequests()>0&&useAppStore.getState().filePreviewHandlers.length===0,target.provider+' popup did not refresh file-preview discovery');
  check(useAppStore.getState().filePreviewExtensions.size===0,'Popup retained a stale preview extension after discovery');
  await until(()=>host.querySelector('.assistant-turn-final table'),target.provider+' popup history missing');
  markdown(host.querySelector('.assistant-turn-final'),target.provider+' popup final');
  discloseLastTurn();await wait();markdown(lastReasoning(),target.provider+' popup history reasoning');
  await click('Copy code',host.querySelector('.assistant-turn-final')!);
  await click('Show raw');check(host.textContent?.includes('Inspect **formatting**'),'Popup user raw toggle failed');await click('Show rendered');
  api.beginPeer();
  await until(()=>lastReasoning()?.textContent?.includes('POPUP_REASONING'),target.provider+' popup peer reasoning missing');
  markdown(lastReasoning(),target.provider+' popup streaming reasoning');
  check(!lastReasoning()?.textContent?.includes('**unfinished'),'Popup reasoning leaked syntax');
  api.peerText();await until(()=>host.textContent?.includes('POPUP_TEXT'),'Popup peer text missing');
  const live=[...host.querySelectorAll('.turn-progress-copy')].at(-1)!;
  markdown(live,'Popup live answer');check(!live.textContent?.includes('](https://exam'),'Popup live answer leaked partial link');
  api.endPeer();await until(()=>[...host.querySelectorAll('.assistant-turn-final')].some(node=>node.textContent?.includes('POPUP_FINAL')),'Popup terminal did not reload saved transcript');
  discloseLastTurn();await wait();markdown(lastReasoning(),'Popup completed reasoning');
  for(const theme of [false,true])for(const scale of [1,1.3]) {
    document.documentElement.classList.toggle('theme-light',theme);document.documentElement.style.setProperty('--font-scale',String(scale));await wait();bounds();
  }
  document.documentElement.classList.remove('theme-light');document.documentElement.style.setProperty('--font-scale','1');
  checks.push(`${target.provider}: real popup preload + worker/legacy history, live peer reasoning/text, final reconciliation, copy, raw toggle and layouts`);
  checks.push(`${target.provider}: popup file-preview discovery clears stale installed-handler state`);
}

async function run() {
  const checks:string[]=[];
  try {
    if(target)await popupChecks(checks);else await workspaceChecks(checks);
    check(api.unexpected.length===0,'Unexpected fixture calls: '+api.unexpected.join(', '));
    (window as any).__markdownSurfaceResult={ok:true,checks};
  }catch(error){(window as any).__markdownSurfaceResult={ok:false,error:String((error as Error).stack||error),unexpected:api.unexpected};}
}
(window as any).__checkMarkdownBounds=bounds;
void run();
