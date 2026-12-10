import React, { useEffect } from 'react';
import { createRoot } from 'react-dom/client';
import { ChatPopupSession } from '@/components/chat-popup/ChatPopupSession';
import { useChatPopupSession } from '@/components/chat-popup/useChatPopupSession';
import { NativeViewOcclusionProvider } from '@/components/NativeViewOcclusion';
import { useTaskNotificationPermissionOnboarding } from '@/components/task-notifications/useTaskNotificationPermissionOnboarding';
import NotificationSettingsSection from '@/components/task-notifications/NotificationSettingsSection';
import { NotificationToast } from '@/components/task-notifications/NotificationToast';
import ChatView from '@/components/ChatView';
import { createInitialSessionStreamState, type SessionStreamState } from '@/lib/session-stream-reducer';
import { applySecondaryTurnEvent } from '@/components/secondary-chat/turn-state';
import { mergeTurnTranscript } from '@/components/secondary-chat/mergeTurnTranscript';
import type { ChatMessage } from '@/lib/types';
import { popupControlFixture } from './popup-control-fixture';
import { chatToolsRegression } from './chat-tools-regression';

const wait = (ms: number) => new Promise(resolve => window.setTimeout(resolve, ms));
function check(value: unknown, message: string): asserts value { if (!value) throw new Error(message); }

async function permissionUi() {
  const original = window.claudeSessions;
  let calls = 0;
  let preferenceWrites = 0;
  let preferences = {
    schemaVersion: 2 as const,
    whenFocused: 'other-sessions' as const,
    focusedStyle: 'in-app' as const,
    kinds: { task_completed: true, approval_required: true, question_required: true },
    sound: { id: 'builtin:chime' as const, volume: 0.8 },
    customSound: null,
  };
  let status = { state:'default', prompt:'request', version:'1', enabled:false, canOpenSettings:true };
  const listeners = new Set<(value: unknown) => void>();
  const publish = () => { for (const listener of listeners) listener(status); return status; };
  window.claudeSessions = { taskNotifications: {
    status: async () => status,
    notNow: async () => { status = { ...status, prompt:'none' }; return publish(); },
    requestPermission: async () => { calls++; status = { ...status, state:'granted', prompt:'none', enabled:true }; return publish(); },
    getPreferences: async () => preferences,
    setPreferences: async (next) => { preferenceWrites++; preferences = next as typeof preferences; return preferences; },
    onPermissionChanged: listener => { listeners.add(listener); return () => { listeners.delete(listener); }; },
  } };
  const host = document.createElement('div'); document.body.append(host);
  const root = createRoot(host);
  function Onboarding() { return useTaskNotificationPermissionOnboarding(); }
  const render = (settings = false) => root.render(<NativeViewOcclusionProvider>
    <Onboarding />{settings ? <NotificationSettingsSection /> : null}
  </NativeViewOcclusionProvider>);
  try {
    render(); await wait(80);
    check(host.textContent?.includes('Allow notifications'), 'fresh installation did not explain permission');
    check(calls === 0, 'startup requested permission without Allow');
    const notNow = Array.from(host.querySelectorAll('button')).find(button => button.textContent === 'Not now');
    notNow?.click(); await wait(50);
    check(!host.querySelector('[role="dialog"]'), 'Not now did not dismiss onboarding');
    render(true); await wait(80);
    const allow = Array.from(host.querySelectorAll('button')).find(button => button.textContent === 'Allow notifications');
    check(allow, 'Settings cannot recover after Not now');
    allow.click(); await wait(80);
    check(Number(calls) === 1 && host.textContent?.includes('Enabled'), 'Settings Allow did not obtain native readback');
    status = { ...status, state:'denied', prompt:'settings' }; publish(); await wait(80);
    check(host.textContent?.includes('Open notification settings'), 'revocation did not surface recovery');
    const range = host.querySelector<HTMLInputElement>('input[type="range"]');
    check(range && !range.disabled, 'volume slider is unavailable');
    const setValue = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set;
    for (const value of ['0.2', '0.6', '1']) {
      setValue?.call(range, value);
      range.dispatchEvent(new Event('input', { bubbles: true }));
      range.dispatchEvent(new Event('change', { bubbles: true }));
    }
    check(!range.disabled, 'volume slider disabled during drag');
    range.dispatchEvent(new Event('pointerup', { bubbles: true }));
    await wait(80);
    check(preferenceWrites === 1, `volume drag wrote preferences ${preferenceWrites} times`);
    check(preferences.sound.volume === 1, 'volume drag did not persist the final value');

    preferenceWrites = 0;
    const pointerDown = new Event('pointerdown', { bubbles: true });
    Object.defineProperty(pointerDown, 'pointerId', { value: 7 });
    range.dispatchEvent(pointerDown);
    for (const value of ['0.9', '0.5', '0.3']) {
      setValue?.call(range, value);
      range.dispatchEvent(new Event('input', { bubbles: true }));
      range.dispatchEvent(new Event('change', { bubbles: true }));
    }
    document.body.dispatchEvent(new Event('pointerup', { bubbles: true }));
    await wait(350);
    check(preferenceWrites === 1, `outside pointer release wrote preferences ${preferenceWrites} times`);
    check(Number(preferences.sound.volume) === 0.3, 'outside pointer release did not persist final volume');

    preferenceWrites = 0;
    for (const value of ['0.4', '0.5', '0.6']) {
      setValue?.call(range, value);
      range.dispatchEvent(new Event('input', { bubbles: true }));
      range.dispatchEvent(new Event('change', { bubbles: true }));
      await wait(0);
      range.dispatchEvent(new KeyboardEvent('keyup', { key: 'ArrowRight', bubbles: true }));
      await wait(20);
    }
    check(preferenceWrites === 3, `keyboard volume changes wrote preferences ${preferenceWrites} times`);
    check(Number(preferences.sound.volume) === 0.6, 'keyboard volume changes lost the final value');
  } finally { root.unmount(); host.remove(); window.claudeSessions = original; }
}

/**
 * The failure recorded in live testing: in a build that cannot obtain OS
 * consent, Allow returns `unknown`. The bridge mirrors main's contract — an
 * explicit choice in this version clears `autoPrompt` — and broadcasts to
 * every permission-state instance, exactly as main does.
 */
async function permissionUiUnverifiableAllow() {
  const original = window.claudeSessions;
  type Status = { state: string; prompt: string; autoPrompt: boolean; version: string; enabled: boolean; canOpenSettings: boolean };
  let status: Status = { state:'default', prompt:'request', autoPrompt:true, version:'1', enabled:false, canOpenSettings:true };
  const listeners = new Set<(value: unknown) => void>();
  const publish = () => { for (const listener of listeners) listener(status); return status; };
  window.claudeSessions = { taskNotifications: {
    status: async () => status,
    notNow: async () => { status = { ...status, prompt:'none', autoPrompt:false }; return publish(); },
    requestPermission: async () => { status = { ...status, state:'unknown', prompt:'request', autoPrompt:false, enabled:true }; return publish(); },
    onPermissionChanged: listener => { listeners.add(listener); return () => { listeners.delete(listener); }; },
  } };
  const host = document.createElement('div'); document.body.append(host);
  const root = createRoot(host);
  function Onboarding() { return useTaskNotificationPermissionOnboarding(); }
  const render = (settings = false) => root.render(<NativeViewOcclusionProvider>
    <Onboarding />{settings ? <NotificationSettingsSection /> : null}
  </NativeViewOcclusionProvider>);
  const button = (label: string) => Array.from(host.querySelectorAll('button')).find(candidate => candidate.textContent === label);
  try {
    // Not now, then Allow from Settings.
    render(); await wait(80);
    check(host.querySelector('[role="dialog"]'), 'fresh installation did not open onboarding');
    button('Not now')?.click(); await wait(50);
    check(!host.querySelector('[role="dialog"]'), 'Not now did not dismiss onboarding');
    render(true); await wait(80);
    const allow = button('Allow notifications');
    check(allow, 'Settings cannot offer Allow after Not now');
    allow.click(); await wait(80);
    check(!host.querySelector('[role="dialog"]'), 'an unverifiable Allow from Settings reopened onboarding over Settings');
    check(host.textContent?.includes('Could not verify system notification access'), 'the Settings error is not visible where the user acted');
    root.render(<NativeViewOcclusionProvider><></></NativeViewOcclusionProvider>); await wait(30);

    // Allow from onboarding itself: the dialog stays open and shows the outcome in place.
    status = { state:'default', prompt:'request', autoPrompt:true, version:'1', enabled:false, canOpenSettings:true };
    render(); await wait(80);
    check(host.querySelector('[role="dialog"]'), 'onboarding did not open before any choice');
    const dialogAllow = Array.from(host.querySelectorAll('[role="dialog"] button')).find(candidate => /Allow/.test(candidate.textContent || ''));
    check(dialogAllow, 'onboarding has no Allow action');
    (dialogAllow as HTMLButtonElement).click(); await wait(80);
    check(host.querySelector('[role="dialog"]'), 'onboarding closed without showing the outcome of its own Allow');
    check(host.textContent?.includes('Could not verify system notification access'), 'onboarding did not show why Allow was not confirmed');
  } finally { root.unmount(); host.remove(); window.claudeSessions = original; }
}

async function inAppToastUi() {
  const original = window.claudeSessions;
  const channel: { current: ((value: unknown) => void) | null } = { current: null };
  window.claudeSessions = { taskNotifications: {
    onInAppNotification: (listener) => { channel.current = listener; return () => { channel.current = null; }; },
  } };
  const host = document.createElement('div'); document.body.append(host);
  const root = createRoot(host);
  const event = (label: string) => ({
    kind: 'task_completed', providerLabel: 'Claude', label, body: 'Finished the requested work.', emittedAt: Date.now(), pendingKind: null,
    activation: { type: 'durable', provider: 'claude', slug: 'project', sessionId: 'session' },
  });
  try {
    root.render(<NotificationToast />); await wait(30);
    channel.current?.(event('Project/claude-sessions')); await wait(30);
    check(host.textContent?.includes('Project/claude-sessions'), 'in-app toast dropped the folder label');
    host.querySelector<HTMLButtonElement>('button')?.click(); await wait(20);

    channel.current?.(event('x'.repeat(121))); await wait(20);
    channel.current?.(event('bad\nlabel')); await wait(20);
    check(!host.querySelector('button'), 'invalid in-app label rendered a toast');

    channel.current?.(event('<b>x</b>')); await wait(20);
    check(host.textContent?.includes('<b>x</b>'), 'markup-shaped label did not render literally');
    check(!host.querySelector('b'), 'markup-shaped label created an element');
  } finally { root.unmount(); host.remove(); window.claudeSessions = original; }
}

async function popupState() {
  const originalFetch=window.fetch;
  let current: ReturnType<typeof useChatPopupSession> | null = null;
  const value = (): ReturnType<typeof useChatPopupSession> => {
    check(current, 'popup hook did not mount');
    return current;
  };
  let active=false, turnId: string | null=null, auth=false, historyReads=0, failHistory=false;
  let peer: ReadableStreamDefaultController<Uint8Array> | null=null;
  const encoder=new TextEncoder();
  const emit=(event: unknown, seq: number)=>peer?.enqueue(encoder.encode(JSON.stringify({turnId,seq,event})+'\n'));
  window.fetch=async(input,init)=>{
    const url=new URL(String(input),'http://fixture');
    if(url.pathname==='/api/session/live-turn'){
      if(new Headers(init?.headers).get('Accept')==='application/x-ndjson'){
        return new Response(new ReadableStream<Uint8Array>({start(controller){
          peer=controller;
          emit({type:'turn',turnId},1);
          emit({type:'user_message',text:'prompt',timestamp:'2026-09-18T00:00:00.000Z'},2);
          emit(auth?{type:'auth_required',provider:'claude_cli',error:'Sign in to continue'}:{type:'delta',text:'live answer'},3);
          if(!active){emit({type:'turn_finished',state:auth?'error':'done'},4);controller.close();peer=null;}
        }}));
      }
      return Response.json({active,turnId,state:active?'active':auth?'error':'done',newestSeq:4});
    }
    historyReads++;
    if (failHistory) return Response.json({error:'Saved history temporarily unavailable'}, {status:500});
    return Response.json({title:'Fixture',messages:[{role:'assistant',text:turnId?'updated durable answer':'old durable answer'}]});
  };
  const host=document.createElement('div');document.body.append(host);
  let root=createRoot(host);
  function Fixture({provider}: {provider:'claude'|'codex'}) {
    const value=useChatPopupSession({provider,slug:'project',sessionId:'session'});
    useEffect(()=>{current=value;});
    return null;
  }
  try {
    root.render(<Fixture provider="claude"/>);await wait(80);
    turnId='quickly-finished';
    await wait(1200);
    check(historyReads>1 && value().messages?.some(message=>message.text==='updated durable answer'), 'completed-between-polls turn was lost');
    auth=true;turnId='failed';
    await wait(1200);
    check(value().error?.includes('Sign in'), 'observed authentication failure was swallowed');
    auth=false;turnId='history-retry';failHistory=true;
    await wait(1200);
    check(value().settling && value().error?.includes('Saved history'), 'failed reconciliation did not retain an actionable error');
    failHistory=false;await value().refresh();await wait(50);
    check(!value().settling && !value().error, 'history retry did not unblock the popup');
    root.unmount();
    active=true;auth=false;turnId='running';
    root=createRoot(host);root.render(<Fixture provider="codex"/>);await wait(100);
    value().onWorkerSnapshot({
      conversationKey:'codex:project:session',
      navigationEpoch:1,
      messages:[{role:'user',text:'prompt',timestamp:'2026-09-18T00:00:00.100Z'},{role:'assistant',text:'live answer'}],
      conversation:{cwd:'/fixture',title:{status:'available',value:'Fixture'},lifecycle:{status:'active',persistedActiveTurn:true},representationRevision:'fixture'},
      hasEarlier:false,loadingEarlier:false,loadEarlier:async()=>false,settingsReady:true,
    });
    await wait(50);
    check(value().messages?.filter(message=>message.text==='live answer').length===1,'worker history and live replay duplicated the answer');
    emit({type:'turn_finished',state:'done'},4);
    (peer as ReadableStreamDefaultController<Uint8Array> | null)?.close();peer=null;
  } finally {root.unmount();host.remove();window.fetch=originalFetch;}
}

async function popupLayout() {
  const originalFetch=window.fetch;
  let fastMode=false;
  let rejectFastSave=false;
  window.fetch=async(input,init)=>{
    const url=new URL(String(input),'http://fixture');
    if(url.pathname==='/api/settings') {
      if(init?.method==='PATCH') {
        if(rejectFastSave) return Response.json({error:'fixture save rejected'},{status:409});
        fastMode=JSON.parse(String(init.body)).agentFastModeByProvider?.claude===true;
      }
      return Response.json({installedProducts:{'chrome-devtools-mcp':true},agentFastModeByProvider:{claude:fastMode,codex:false}});
    }
    const controls = popupControlFixture(url);
    if (controls) return controls;
    if(String(input).includes('live-turn')) return Response.json({active:false});
    return Response.json({title:'Fixture',messages:[{role:'assistant',text:'Readable transcript'}]});
  };
  const style=document.createElement('link');style.rel='stylesheet';style.href='globals.css';
  document.head.append(style);
  await new Promise<void>((resolve,reject)=>{style.onload=()=>resolve();style.onerror=()=>reject(new Error('Production CSS unavailable'));});
  const host=document.createElement('div');host.style.cssText='width:100%;height:100%';document.body.append(host);
  const root=createRoot(host);
  try {
    root.render(<ChatPopupSession target={{provider:'claude',slug:'project',sessionId:'session'}}/>);
    await wait(100);
    const fast=[...host.querySelectorAll<HTMLButtonElement>('button')].find(button=>button.textContent?.trim()==='Fast');
    check(fast&&fast.getAttribute('aria-pressed')==='false'&&fast.title.includes('Fixture Fast capability'),'popup Fast control missing provider capability');
    fast.click();await wait(60);
    check(fastMode&&fast.getAttribute('aria-pressed')==='true','popup Fast save did not confirm shared preference');
    rejectFastSave=true;fast.click();await wait(60);
    check(fast.getAttribute('aria-pressed')==='true','popup Fast failed save did not roll back');
    for(const scale of [1,1.08,1.3]) {
      document.documentElement.style.setProperty('--font-scale',String(scale));await wait(30);
      const composer=host.querySelector<HTMLElement>('#chat-input');
      check(composer && composer.getBoundingClientRect().bottom<=window.innerHeight+1,'popup composer clipped at '+scale);
      check(composer.getBoundingClientRect().height>40,'popup composer collapsed at '+scale);
    }
  } finally {root.unmount();host.remove();style.remove();document.documentElement.style.removeProperty('--font-scale');window.fetch=originalFetch;}
}

async function stableStreamingRow() {
  const host=document.createElement('div');document.body.append(host);
  const root=createRoot(host);
  const style=document.createElement('link');style.rel='stylesheet';style.href='globals.css';document.head.append(style);
  await new Promise<void>((resolve,reject)=>{style.onload=()=>resolve();style.onerror=()=>reject(new Error('Production CSS unavailable'));});
  let history: ChatMessage[]=[{role:'assistant',text:'Earlier answer',timestamp:'2026-09-17T00:00:00.000Z',transcriptItemId:'saved-earlier'}];
  let state: SessionStreamState={...createInitialSessionStreamState(),userMessage:{text:'Stream without blinking',timestamp:'2026-09-18T00:00:00.000Z'}};
  state=applySecondaryTurnEvent(state,{type:'turn',turnId:'stable-popup-turn'},'/session');
  state=applySecondaryTurnEvent(state,{type:'delta',text:'First'},'/session');
  const render=()=>root.render(<ChatView
    surface="chat-popup" title="Stable stream" meta="codex" source="local" provider="codex"
    messages={mergeTurnTranscript(history,state)} loading={false} error={null} responding
    conversationKey="codex:fixture:stable" attachmentsEnabled={false} onSendMessage={async()=>{}}
  />);
  try {
    render();await wait(40);
    const first=Array.from(host.querySelectorAll<HTMLElement>('.msg.assistant')).at(-1);
    const firstUser=host.querySelector<HTMLElement>('.msg.user');
    check(first,'streaming assistant row did not render');
    check(firstUser,'streaming user row did not render');
    check(getComputedStyle(firstUser).animationName==='none','stable sender row replayed the generic entrance animation');
    history=[...history,{role:'user',text:'Stream without blinking',timestamp:'2026-09-18T00:00:01.000Z',transcriptItemId:'saved-current-user'}];
    state=applySecondaryTurnEvent(state,{type:'delta',text:' second'},'/session');
    render();await wait(40);
    const second=Array.from(host.querySelectorAll<HTMLElement>('.msg.assistant')).at(-1);
    const secondUser=host.querySelector<HTMLElement>('.msg.user');
    check(second===first,`streaming delta remounted the assistant row and replayed its fade animation (${first.dataset.historyKey} -> ${second?.dataset.historyKey})`);
    check(secondUser===firstUser,`persisted polling remounted the sender row (${firstUser.dataset.historyKey} -> ${secondUser?.dataset.historyKey})`);
    const assistantText=Array.from(host.querySelectorAll<HTMLElement>('.msg.assistant')).map(node=>node.textContent).join('|');
    check(assistantText.includes('First second'),`streaming row did not update in place: ${assistantText}`);
  } finally {root.unmount();host.remove();style.remove();}
}

export async function notificationUiRegression() {
  await permissionUi();
  await permissionUiUnverifiableAllow();
  await inAppToastUi();
}

export async function notificationPopupRegression() {
  await notificationUiRegression();
  await popupState();
  await popupLayout();
  await stableStreamingRow();
  await chatToolsRegression();
}
