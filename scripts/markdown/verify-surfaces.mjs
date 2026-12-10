import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import electron from 'electron';

const root=process.cwd();
const scratch=fs.mkdtempSync(path.join(os.tmpdir(),'cortex-markdown-surfaces-'));
const build=await Bun.build({
  entrypoints:['scripts/markdown/surfaces-harness.tsx'],outdir:scratch,target:'browser',format:'esm',minify:true,
  define:{
    'process.env.NODE_ENV':'"production"',
    'process.env.NEXT_PUBLIC_APP_PRODUCT_ID':JSON.stringify(process.env.APP_PRODUCT_ID||'cortex'),
    'process.env.APP_PRODUCT_ID':JSON.stringify(process.env.APP_PRODUCT_ID||'cortex'),
    'process.env':'{}',
  },
  plugins:[{name:'surface-svg',setup(builder){builder.onLoad({filter:/\.svg$/},()=>({contents:"import React from 'react';export default function Svg(props){return React.createElement('svg',props)}",loader:'jsx'}));}}],
});
if(!build.success)throw new Error(build.logs.map(String).join('\n'));
const js=build.outputs.find(output=>output.path.endsWith('.js'));
const css=build.outputs.find(output=>output.path.endsWith('.css'));
fs.writeFileSync(path.join(scratch,'globals.css'),fs.readFileSync('app/globals.css','utf8').replace(/^@import\s+['"]@xterm\/xterm\/css\/xterm\.css['"];?\s*/m,''));
fs.writeFileSync(path.join(scratch,'index.html'),`<!doctype html><meta charset="utf-8"><link rel="stylesheet" href="/globals.css"><link rel="stylesheet" href="/${path.basename(css.path)}"><style>html,body{height:100%;width:100%;margin:0;overflow:hidden}</style><script type="module" src="/${path.basename(js.path)}"></script>`);
fs.writeFileSync(path.join(scratch,'workspace-preload.cjs'),"const {contextBridge,ipcRenderer}=require('electron');contextBridge.exposeInMainWorld('claudeSessions',{chatPopup:{open:target=>ipcRenderer.invoke('chat-popup:open',target)}});");
fs.writeFileSync(path.join(scratch,'main.cjs'),`
const {app,BrowserWindow,ipcMain}=require('electron');
const http=require('node:http'),fs=require('node:fs'),path=require('node:path');
const {createChatPopupController}=require(${JSON.stringify(path.join(root,'electron/chat-popup-main.js'))});
const scratch=${JSON.stringify(scratch)};
app.setPath('userData',path.join(scratch,'user-data'));app.setPath('sessionData',path.join(scratch,'session-data'));
const wait=ms=>new Promise(resolve=>setTimeout(resolve,ms));
let server,controller,workspace,clipboardText='';
async function result(window,label,errors){
  const end=Date.now()+45000;
  while(Date.now()<end){
    if(window.isDestroyed())throw new Error(label+' window closed before verification');
    const value=await window.webContents.executeJavaScript('window.__markdownSurfaceResult || null');
    if(value){if(!value.ok)throw new Error(label+': '+JSON.stringify(value));return value;}await wait(50);
  }
  throw new Error(label+' timed out: '+errors.join(' | '));
}
app.whenReady().then(async()=>{
  const results=[];
  const errors=[];
  try{
    server=http.createServer((req,res)=>{
      const pathname=new URL(req.url,'http://localhost').pathname;
      const filename=pathname==='/'?'index.html':path.basename(pathname);
      const file=path.join(scratch,filename);
      if(!fs.existsSync(file)||fs.statSync(file).isDirectory()){res.writeHead(404);res.end();return;}
      res.setHeader('Content-Type',filename.endsWith('.js')?'text/javascript':filename.endsWith('.css')?'text/css':'text/html');res.end(fs.readFileSync(file));
    });
    await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
    const url='http://127.0.0.1:'+server.address().port+'/';
    workspace=new BrowserWindow({show:true,width:1000,height:820,webPreferences:{preload:path.join(scratch,'workspace-preload.cjs'),contextIsolation:true,sandbox:true,backgroundThrottling:false}});
    workspace.webContents.on('console-message',(_,level,message)=>{if(level===3)errors.push('workspace: '+message);});
    workspace.webContents.on('did-fail-load',(_,code,description)=>errors.push('workspace load: '+code+' '+description));
    controller=createChatPopupController({BrowserWindow,clipboard:{readText:()=>clipboardText,writeText:text=>{clipboardText=text;}},ipcMain,shell:{openExternal(){throw new Error('Fixture attempted external navigation');}},getMainWindow:()=>workspace,getAppUrl:()=>url});
    await workspace.loadURL(url);
    results.push(await result(workspace,'workspace',errors));
    fs.writeFileSync(path.join(scratch,'workspace.png'),(await workspace.webContents.capturePage()).toPNG());
    for(const provider of ['claude','codex','meta','local','antigravity','grok','kimi']){
      const target={provider,slug:'markdown-fixture',sessionId:'markdown-'+provider};
      await workspace.webContents.executeJavaScript('window.claudeSessions.chatPopup.open('+JSON.stringify(target)+')');
      const popup=BrowserWindow.getAllWindows().find(window=>window!==workspace);
      if(!popup)throw new Error('Native popup missing for '+provider);
      popup.webContents.on('console-message',(_,level,message)=>{if(level===3)errors.push(message);});
      results.push(await result(popup,provider,errors));
      if(clipboardText!=='const answer = 42;')throw new Error('Popup native clipboard IPC failed for '+provider);
      clipboardText='';
      const prefs=popup.webContents.getLastWebPreferences();
      if(!prefs.sandbox||!prefs.contextIsolation||prefs.nodeIntegration)throw new Error('Popup security boundary changed');
      await workspace.webContents.executeJavaScript('window.claudeSessions.chatPopup.open('+JSON.stringify(target)+')');
      if(controller.count()!==1)throw new Error('Open same session duplicated window');
      popup.setSize(520,640);await wait(80);
      await popup.webContents.executeJavaScript('window.__checkMarkdownBounds()');
      if(provider==='claude'||provider==='codex'){
        fs.writeFileSync(path.join(scratch,provider+'-popup-dark.png'),(await popup.webContents.capturePage()).toPNG());
        await popup.webContents.executeJavaScript('document.documentElement.classList.add("theme-light")');await wait(350);
        fs.writeFileSync(path.join(scratch,provider+'-popup-light.png'),(await popup.webContents.capturePage()).toPNG());
      }
      popup.close();await wait(30);
      if(controller.count()!==0)throw new Error('Popup close did not release record');
    }
    if(errors.length)throw new Error('Renderer errors: '+errors.join(' | '));
    fs.writeFileSync(path.join(scratch,'result.json'),JSON.stringify({ok:true,results,native:'production open IPC, controller, preload, ready/focus, identity reuse and close for all seven providers'}));
  }catch(error){fs.writeFileSync(path.join(scratch,'result.json'),JSON.stringify({ok:false,error:String(error.stack||error)}));}
  finally{controller?.dispose();workspace?.destroy();server?.close();app.quit();}
});
`);
const syntax=Bun.spawnSync(['node','--check',path.join(scratch,'main.cjs')]);
if(syntax.exitCode!==0)throw new Error(syntax.stderr.toString());
const child=Bun.spawn([electron,path.join(scratch,'main.cjs')],{cwd:root,env:process.env,stdout:Bun.file(path.join(scratch,'stdout.log')),stderr:Bun.file(path.join(scratch,'stderr.log'))});
const timeout=setTimeout(()=>child.kill('SIGTERM'),180_000);
const exit=await child.exited;
clearTimeout(timeout);
const stderr=fs.readFileSync(path.join(scratch,'stderr.log'),'utf8');
console.log('Artifacts:',scratch);
const file=path.join(scratch,'result.json');
if(!fs.existsSync(file))throw new Error(stderr);
const result=JSON.parse(fs.readFileSync(file,'utf8'));
console.log(JSON.stringify(result));
if(exit!==0||!result.ok)process.exitCode=1;
