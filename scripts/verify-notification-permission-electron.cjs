'use strict';
const fs = require('node:fs'), os = require('node:os'), path = require('node:path');
const assert = require('node:assert/strict');

if (!process.versions.electron) {
  const {spawnSync}=require('node:child_process');
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'cortex-native-permission-'));
  try {
    const environment={...process.env};
    delete environment.ELECTRON_RUN_AS_NODE;
    const result=spawnSync(require('electron'),[__filename,root],{encoding:'utf8',timeout:15000,env:environment});
    assert.equal(result.status,0,result.stderr || result.stdout);
    console.log(result.stdout.trim());
  } finally { fs.rmSync(root,{recursive:true,force:true}); }
} else {
  const {app,BrowserWindow,session}=require('electron');
  const {createTaskNotificationPermissionPolicy}=require('../electron/task-notification-permission-main');
  const root=process.argv[2];
  for(const name of ['userData','sessionData']) {const dir=path.join(root,name);fs.mkdirSync(dir,{recursive:true});app.setPath(name,dir);}
  app.whenReady().then(async()=>{
    const server=require('node:http').createServer((_req,res)=>res.end('<!doctype html><title>Permission proof</title>'));
    await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
    const policy=createTaskNotificationPermissionPolicy();
    const isolated=session.fromPartition('notification-permission-proof');
    let checks=0;
    isolated.setPermissionCheckHandler((...args)=>{checks++;return policy.allowsPermissionCheck(...args);});
    isolated.setPermissionRequestHandler((_wc,_permission,callback)=>callback(false));
    const window=new BrowserWindow({show:false,webPreferences:{session:isolated,sandbox:true,contextIsolation:true}});
    await window.loadURL('http://127.0.0.1:'+server.address().port+'/');
    assert.notEqual(await window.webContents.executeJavaScript('Notification.permission'),'granted');
    assert(checks>0,'real Chromium permission check must reach the policy');
    if(process.platform==='darwin') {
      const native=require('../native/notification-permission/build/permission.node');
      const observed=await native.status(); // Query only: never request/show.
      assert(['default','denied','granted','unknown'].includes(observed));
    }
    console.log('Electron permission read does not grant consent; native adapter query loads: PASS');
    window.destroy();server.close();app.quit();
  }).catch(error=>{console.error(error);app.exit(1);});
}
