/** Renderer-only race/privacy regression. Real provider/UI acceptance is separate. */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'voice-history-navigation-'));
const require = createRequire(import.meta.url), { chromium } = require('playwright-core');
let javascript = '', locked = false, browser: any;
const server = http.createServer((request, response) => {
  if (request.url === '/client.js') { response.setHeader('Content-Type','text/javascript'); response.end(javascript); return; }
  if (request.url?.startsWith('/api/voice/history?')) {
    const owner = new URL(request.url, 'http://fixture').searchParams.get('sessionId');
    response.setHeader('Content-Type','application/json');
    if (locked && owner === 'A') { response.statusCode=423; response.end(JSON.stringify({error:'Unlock this conversation.'})); return; }
    response.end(JSON.stringify({rows:[{id:owner+':1',role:'user',text:'private voice '+owner,timestamp:10,sequence:1},{id:owner+':2',role:'assistant',text:'reply '+owner,timestamp:20,sequence:2}],before:null})); return;
  }
  response.end('<div id="root"></div>');
});
try {
  const output=path.join(scratch,'client.js');
  execFileSync(process.execPath,['build',path.join(root,'scripts/voice-tests/history-navigation-fixture.tsx'),'--target=browser','--format=iife','--outfile='+output],{cwd:root,stdio:'pipe'});
  javascript=fs.readFileSync(output,'utf8');
  await new Promise<void>(resolve=>server.listen(0,'127.0.0.1',resolve));
  const chrome='/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
  browser=await chromium.launch({headless:true,executablePath:process.env.CORTEX_VOICE_TEST_BROWSER||(fs.existsSync(chrome)?chrome:undefined)});
  const page=await browser.newPage(),url='http://127.0.0.1:'+(server.address() as any).port;
  const open=async()=>{await page.goto(url);await page.addScriptTag({url:'/client.js'});};
  const waitFor=async(owner:string)=>page.waitForFunction((owner:string)=>document.querySelector('[data-history]')?.textContent==='private voice '+owner+'|reply '+owner,owner);
  await open(); await waitFor('A');
  await page.evaluate(()=>{const g=window as any;g.voiceHistoryHarness.render({owner:'B'});}); await waitFor('B');
  await page.evaluate(()=>{
    const g=window as any, original=window.fetch.bind(window);
    window.fetch=async (input:any,init:any)=>{
      if(String(input).includes('sessionId=A')&&g.holdA) return new Promise<Response>(resolve=>{g.releaseA=()=>resolve(new Response(JSON.stringify({rows:[{id:'late:1',role:'user',text:'late private A',timestamp:30,sequence:3}],before:null})));});
      return original(input,init);
    };
    g.holdA=true;g.voiceHistoryHarness.render({owner:'A'});
  });
  await page.waitForFunction(()=>typeof(window as any).releaseA==='function');
  await page.evaluate(()=>(window as any).voiceHistoryHarness.render({owner:'B'})); await waitFor('B');
  await page.evaluate(()=>{const g=window as any;g.releaseA();g.holdA=false;});
  await page.waitForTimeout(100); await waitFor('B');
  assert.equal(await page.locator('[data-history]').textContent(),'private voice B|reply B');
  await page.evaluate(()=>(window as any).voiceHistoryHarness.render({owner:'A'})); await waitFor('A');
  await page.evaluate(()=>(window as any).voiceHistoryHarness.render({owner:'A',callId:'A'}));
  await page.waitForFunction(()=>document.querySelector('[data-history]')?.textContent==='');
  await page.evaluate(()=>(window as any).voiceHistoryHarness.render({owner:'A'})); await waitFor('A');
  locked=true;await page.evaluate(()=>(window as any).voiceHistoryHarness.lockChanged());
  await page.waitForFunction(()=>!!document.querySelector('[data-error]')?.textContent);
  assert.equal(await page.locator('[data-history]').textContent(),'');
  locked=false;await page.evaluate(()=>(window as any).voiceHistoryHarness.lockChanged()); await waitFor('A');
  await open();await waitFor('A');
  console.log('Voice history renderer: A→B→A, ignored-abort late response, own live-call exclusion, lock revocation/unlock and full renderer remount passed.');
} finally {
  await browser?.close();server.closeAllConnections();await new Promise<void>(resolve=>server.close(()=>resolve()));fs.rmSync(scratch,{recursive:true,force:true});
}
