'use strict';
const assert=require('node:assert/strict');
const test=require('node:test');
const {createTaskNotificationActivation}=require('./task-notification-activation');
const target={type:'durable',provider:'codex',slug:'project',sessionId:'session'};
function fixture() {
  const calls=[];const requests=[];
  const contents={mainFrame:{url:'http://localhost:3100/'},send:(...args)=>calls.push(args)};
  const main={webContents:contents,isDestroyed:()=>false,show:()=>calls.push('show-main'),focus:()=>calls.push('focus-main')};
  const handlers=new Map();
  let attention=null, hudMatches=false, popupMatches=false, resolved=null;
  const controller=createTaskNotificationActivation({
    ipcMain:{handle:(name,fn)=>handlers.set(name,fn),removeHandler:name=>handlers.delete(name)},
    getAppUrl:()=> 'http://localhost:3100',getMainWindow:()=>main,getMainAttention:()=>attention,
    getPopup:()=>({focusAttention:()=>popupMatches,open:async value=>{calls.push(['open-popup',value]);popupMatches=true;}}),
    getHud:()=>({focusAttention:()=>hudMatches,ownsWebContents:()=>false}),
    restoreWorkspace:async()=>{calls.push('restore-workspace');return {window:main};},
    hostToken:'host-token',
    fetchImpl:async(url,init={})=>{requests.push({url:String(url),init});return init.method==='POST'
      ? {ok:true,json:async()=>({ok:true})}
      : {ok:true,json:async()=>({activation:resolved})};},
  });
  return {controller,calls,requests,main,handlers,setAttention:v=>attention=v,setHud:v=>hudMatches=v,setResolved:v=>resolved=v};
}
test('attention restores existing owners; otherwise opens an observer without disconnecting main',async()=>{
  const f=fixture();
  f.setHud(true);await f.controller.activate(target,'approval');
  assert.deepEqual(f.calls,[],'HUD ownership must not invoke workspace recovery/close');
  f.setHud(false);f.setAttention({activation:target,pendingKind:'approval'});
  await f.controller.activate(target,'approval');
  assert(f.calls.includes('focus-main'));
  assert(f.calls.some(value=>Array.isArray(value)&&value[0]==='task-notifications:focus-attention'));
  f.calls.length=0;f.setAttention({activation:target,pendingKind:null});
  await f.controller.activate(target,'approval');
  assert(f.calls.includes('focus-main'),'the chat already on screen is focused, not duplicated');
  assert(!f.calls.some(value=>Array.isArray(value)&&value[0]==='open-popup'));
  f.calls.length=0;f.setAttention(null);
  await f.controller.activate(target,'approval');
  assert.deepEqual(f.calls,[['open-popup',target]]);
  f.controller.dispose();
});
test('first-turn notification restores exact draft owner, then resolves canonical adoption',async()=>{
  const f=fixture();const draft={type:'draft',provider:'codex',draftId:'00000000-0000-0000-0000-000000000001'};
  const own=f.handlers.get('task-notifications:own-draft');
  assert.throws(()=>own({sender:{},senderFrame:{}},{draftId:draft.draftId,key:'draft-key'}));
  own({sender:f.main.webContents,senderFrame:f.main.webContents.mainFrame},{draftId:draft.draftId,key:'draft-key'});
  f.setAttention({conversationKey:'draft-key'});
  await f.controller.activate(draft,'approval');
  assert(f.calls.includes('focus-main'));
  assert(!f.calls.includes('restore-workspace'));
  f.calls.length=0;f.setAttention({conversationKey:'other'});f.setResolved(target);
  await f.controller.activate(draft,'question');
  assert.deepEqual(f.calls,[['open-popup',target]]);
  f.controller.dispose();
});
test('in-app toast activation accepts only the exact workspace top frame',async()=>{
  const f=fixture();
  const activate=f.handlers.get('task-notifications:activate');
  await activate({sender:f.main.webContents,senderFrame:f.main.webContents.mainFrame},{activation:target,pendingKind:null});
  assert(f.calls.includes('restore-workspace'));
  assert.throws(()=>activate({sender:{},senderFrame:f.main.webContents.mainFrame},{activation:target,pendingKind:null}));
  f.controller.dispose();
});
test('allow once is top-frame-only and uses the private host token',async()=>{
  const f=fixture();
  const allow=f.handlers.get('task-notifications:allow-once');
  const action={type:'allow_once',token:'00000000-0000-0000-0000-000000000001'};
  assert.throws(()=>allow({sender:{},senderFrame:{}},action));
  assert.equal(await allow({sender:f.main.webContents,senderFrame:f.main.webContents.mainFrame},action),true);
  assert.equal(f.requests[0].init.method,'POST');
  assert.equal(f.requests[0].init.headers['x-cortex-task-notification-token'],'host-token');
  assert.deepEqual(JSON.parse(f.requests[0].init.body),{token:action.token});
  f.controller.dispose();
});
