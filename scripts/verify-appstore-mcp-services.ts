import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
const root=fs.mkdtempSync(path.join(process.platform === 'win32' ? os.tmpdir() : '/tmp', 'capps-'));
process.env.CORTEX_APPS_ROOT=root;
const {withInstalledAppServices,waitForInstalledAppServices}=await import('../lib/engines/installed-app-services');
const {ENGINE_KINDS}=await import('../lib/engines/types');
try{
 for(const kind of ENGINE_KINDS){
  let calls=0;
  const engine:any={kind,listProjects:()=>[],readSession:()=>({}),runTurn:async(input:any)=>{calls++;return {slug:'fixture',sessionId:'fixture',reply:input.prompt};}};
  const wrapped=withInstalledAppServices(engine);
  assert.equal(withInstalledAppServices(engine),wrapped);
  assert.equal(wrapped.kind,kind);
  const input={prompt:'test'};
  assert.equal((await wrapped.runTurn(input)).reply,'test');assert.equal(calls,1);
  const stop=new AbortController();stop.abort();
  await assert.rejects(wrapped.runTurn({prompt:'stop',signal:stop.signal}),(e:any)=>e.name==='InterruptError');
  assert.equal(calls,1);
 }
 const stop=new AbortController();
 const pending=waitForInstalledAppServices(new Promise(()=>{}),stop.signal);
 stop.abort();
 await assert.rejects(pending,(e:any)=>e.name==='InterruptError');
 console.log('verify:appstore-mcp-services PASS (all seven engines, identity, empty install set, Stop before/during readiness)');
}finally{fs.rmSync(root,{recursive:true,force:true});}
