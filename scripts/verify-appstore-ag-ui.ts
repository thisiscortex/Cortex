import fs from 'node:fs';
import assert from 'node:assert/strict';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';

const root=fs.mkdtempSync(path.join(process.platform === 'win32' ? os.tmpdir() : '/tmp', 'caguitest-'));
process.env.CORTEX_APPS_ROOT=root;
const {startHostBridge}=await import('../lib/appstore/host-bridge/server');
const {connectAgUi}=await import('../packages/app-sdk/ag-ui.mjs');
const {parseAppAgUiInput,AppAgUiError}=await import('../lib/appstore/ag-ui/contract');
const {APP_AG_UI_PROVIDER_SUPPORT,selectLiveAntigravityAgUiModel,selectLiveClaudeAgUiModel,selectLiveCodexAgUiModel,selectLiveGrokAgUiModel}=await import('../lib/appstore/ag-ui/runtime');
assert.equal(APP_AG_UI_PROVIDER_SUPPORT.meta,true);
assert.equal(APP_AG_UI_PROVIDER_SUPPORT.antigravity,true);
const liveCodexSelection=selectLiveCodexAgUiModel(
 {provider:'codex',model:'gpt-5.5',reasoning:'high'},
 {provider:'codex',source:'provider',models:[{value:'gpt-6.2-sol',label:'GPT-6.2 Sol',contextWindow:1000000,reasoningLevels:['low','medium'],defaultReasoning:'medium'}],activeModel:'gpt-6.2-sol',activeReasoning:'medium',fetchedAt:new Date().toISOString(),expiresAt:new Date(Date.now()+60000).toISOString()},
);
assert.deepEqual(liveCodexSelection,{provider:'codex',model:'gpt-6.2-sol',reasoning:'medium'});
const liveClaudeSelection=selectLiveClaudeAgUiModel(
 {provider:'claude',model:'opus',reasoning:'high'},
 {provider:'claude',source:'provider',models:[{value:'sonnet',label:'Sonnet',contextWindow:200000,reasoningLevels:['low','medium'],defaultReasoning:'medium'}],activeModel:'opus',activeReasoning:'high',fetchedAt:new Date().toISOString(),expiresAt:new Date(Date.now()+60000).toISOString()},
);
assert.deepEqual(liveClaudeSelection,{provider:'claude',model:'sonnet',reasoning:'medium'});
const liveGrokSelection=selectLiveGrokAgUiModel(
 {provider:'grok',model:'grok-4.5',reasoning:'high'},
 {provider:'grok',source:'provider',models:[{value:'grok-4.7',label:'Grok 4.7',contextWindow:256000,reasoningLevels:['medium'],defaultReasoning:'medium'}],activeModel:'grok-4.7',activeReasoning:'medium',fetchedAt:new Date().toISOString(),expiresAt:new Date(Date.now()+60000).toISOString()},
);
assert.deepEqual(liveGrokSelection,{provider:'grok',model:'grok-4.7',reasoning:'medium'});
const liveAntigravitySelection=selectLiveAntigravityAgUiModel(
 {provider:'antigravity',model:'stale-model',reasoning:'high'},
 {provider:'antigravity',source:'provider',models:[{value:'gemini-live',label:'Gemini Live',contextWindow:1000000,reasoningLevels:['low','medium'],defaultReasoning:'medium'}],activeModel:'gemini-live',activeReasoning:'medium',fetchedAt:new Date().toISOString(),expiresAt:new Date(Date.now()+60000).toISOString()},
);
assert.deepEqual(liveAntigravitySelection,{provider:'antigravity',model:'gemini-live',reasoning:'medium'});
let calls=0;
const selection={provider:'codex' as const,model:'fixture-model',reasoning:'medium' as const};
const runner={
 selection:()=>selection,
 async run(input:any,signal:AbortSignal){
  calls++;
  if(input.runId==='error')throw new Error('private-provider-credential');
  if(input.runId==='abort')return await new Promise<any>((_resolve,reject)=>{
    const cancel=()=>reject(new DOMException('cancelled','AbortError'));
    if(signal.aborted)cancel();else signal.addEventListener('abort',cancel,{once:true});
  });
  return {selection,text:input.tools.length?null:'fixture text',toolCalls:input.tools.length?[{id:'call_fixture',name:input.tools[0].name,arguments:{value:3}}]:[]};
 }
};
const input=(runId:string,tools:any[]=[])=>({threadId:'thread',runId,messages:[{role:'user',content:'test'}],tools});
const bridges:any[]=[];
function rawRequest(bridge:any,path:string,token:string,body:any,encoded=false){
 return new Promise<any>((resolve,reject)=>{
  const request=http.request({socketPath:bridge.grant.endpoint,path,method:'POST',headers:{
    'x-cortex-host-token':token,'content-type':'application/json'}},res=>{
    let text='';res.on('data',chunk=>text+=chunk);res.on('end',()=>resolve({status:res.statusCode,text}));
 });request.on('error',reject);request.end(encoded?body:JSON.stringify(body));
 });
}
try {
 for(const key of ['CORTEX_HOST_ENDPOINT','CORTEX_HOST_TOKEN','CORTEX_APP_ID'])delete process.env[key];
 assert.equal(connectAgUi(),null);
 const denied=await startHostBridge({appId:'denied',permissions:[],agUi:runner});bridges.push(denied);
 const refused=await rawRequest(denied,'/v1/ag-ui',denied.grant.token,input('no-permission'));
 assert.equal(refused.status,403);assert.equal(calls,0);
 const allowed=await startHostBridge({appId:'allowed',permissions:['llm:invoke'],agUi:runner});bridges.push(allowed);
 const wrong=await rawRequest(allowed,'/v1/ag-ui',denied.grant.token,input('wrong-token'));
 assert.equal(wrong.status,401);assert.equal(calls,0);
 const malformed=await rawRequest(allowed,'/v1/ag-ui',allowed.grant.token,{messages:[]});
 assert.equal(malformed.status,400);assert.equal(calls,0);
 const invalidJson=await rawRequest(allowed,'/v1/ag-ui',allowed.grant.token,'{',true);
 assert.equal(invalidJson.status,400);assert.equal(JSON.parse(invalidJson.text).code,'invalid_json');
 for(const known of [false,true]){
  const unavailable=await startHostBridge({appId:known?'unsupported':'unavailable',permissions:['llm:invoke'],agUi:{
   ...runner,selection:()=>{throw known
    ?new AppAgUiError('Unsupported provider.','app_ag_ui_provider_unsupported',409)
    :new Error('private-provider-credential');}
  }});bridges.push(unavailable);
  const refused=await rawRequest(unavailable,'/v1/ag-ui',unavailable.grant.token,input('provider-setup'));
  assert.equal(refused.status,known?409:503);
  assert.equal(JSON.parse(refused.text).code,known?'app_ag_ui_provider_unsupported':'host_error');
  assert.ok(!refused.text.includes('private-provider'));
  assert.equal(calls,0,'selection failures must not invoke inference');
 }
 assert.throws(()=>parseAppAgUiInput({...input('many'),tools:Array.from({length:1025},(_,i)=>({name:'tool_'+i}))}));
 assert.throws(()=>parseAppAgUiInput({...input('huge'),messages:[{role:'user',content:'x'.repeat(300001)}]}));
 assert.throws(()=>parseAppAgUiInput(input('duplicates',[{name:'same'},{name:'same'}])));
 Object.assign(process.env,allowed.env);
 const client=connectAgUi()!;assert.deepEqual(await client.provider(),selection);
 const text=await client.run(input('text'));
 assert.equal(text.text,'fixture text');
 assert.deepEqual(text.events.map((e:any)=>e.type),['RUN_STARTED','CUSTOM','TEXT_MESSAGE_START','TEXT_MESSAGE_CONTENT','TEXT_MESSAGE_END','RUN_FINISHED']);
 const tool=await client.run(input('tool',[{name:'add',parameters:{type:'object'}}]));
 assert.equal(tool.toolCalls[0].name,'add');assert.deepEqual(JSON.parse(tool.toolCalls[0].arguments),{value:3});
 assert.deepEqual(tool.selection,selection);
 await assert.rejects(client.run(input('error')),(e:any)=>e.code==='app_ag_ui_provider_error'&&!e.message.includes('private-provider'));
 const controller=new AbortController();
 await assert.rejects(client.run(input('abort'),{signal:controller.signal,onEvent:(e:any)=>{if(e.type==='RUN_STARTED')controller.abort();}}));
 const complete=await rawRequest(allowed,'/v1/call',allowed.grant.token,{method:'llm.complete',params:input('rpc')});
 assert.equal(complete.status,200);assert.equal(JSON.parse(complete.text).body,undefined);
 assert.equal(JSON.parse(complete.text).result.text,'fixture text');
 console.log('verify:appstore-ag-ui PASS (auth, permission, bounded input, SSE chronology, app tools, RPC, cancellation, redaction)');
} finally {
 for(const bridge of bridges.reverse())await bridge.close();
 fs.rmSync(root,{recursive:true,force:true});
}
