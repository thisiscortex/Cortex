const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawn, execFileSync } = require('node:child_process');
if (!process.versions.electron) {
  const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'cortex-brain-ui-'));
  const repo = path.resolve(__dirname, '..');
  fs.symlinkSync(path.join(repo, 'node_modules'), path.join(scratch, 'node_modules'), process.platform === 'win32' ? 'junction' : 'dir');
  const entry = path.join(scratch, 'fixture.tsx');
  fs.writeFileSync(entry, `
    import React from ${JSON.stringify(require.resolve('react'))};
    import {createRoot} from ${JSON.stringify(require.resolve('react-dom/client'))};
    import {usePerspectiveState} from ${JSON.stringify(path.join(repo, 'components/perspectives/usePerspectiveState.ts'))};
    let prefs = {version:1,initialized:true,pinnedIds:['brain-a'],view:'list'};
    let delayRead=false, delayWrite=false, releaseRead, releaseWrite, poll, calls=[];
    window.setInterval = callback => {poll=callback; return 1};
    window.clearInterval = () => {};
    Object.defineProperty(document,'visibilityState',{value:'visible'});
    window.fetch = async (url, init={}) => {
      calls.push({url,method:init.method||'GET'});
      if (url === '/api/perspectives/preferences') {
        if (init.method==='PUT') {
          const next={...prefs,...JSON.parse(init.body)};
          if(delayWrite) await new Promise(resolve=>{releaseWrite=resolve});
          prefs=next;
          return Response.json(prefs);
        }
        const snapshot=structuredClone(prefs);
        if(delayRead) {delayRead=false; await new Promise(resolve=>{releaseRead=resolve})}
        return Response.json(snapshot);
      }
      if(url === '/api/perspectives') return Response.json({perspectives:[]});
      return Response.json({perspective:null,timeline:[]});
    };
    function Harness(){window.flow=usePerspectiveState({provider:'codex',slug:'fixture',sessionId:'fixture'});return <div>Brain preference fixture</div>}
    createRoot(document.getElementById('root')).render(<Harness/>);
    const tick=()=>new Promise(resolve=>setTimeout(resolve,20));
    window.test=async()=>{
      for(let i=0;i<100&&!window.flow;i++) await tick();
      for(let i=0;i<100&&window.flow.loading;i++) await tick();
      const check=(ok,message)=>{if(!ok)throw new Error(message)};
      check(window.flow.pinnedIds.join() === 'brain-a','initial authoritative read');
      delayRead=true;
      const stale=window.flow.refresh();
      await tick();
      delayWrite=true;
      const mutation=window.flow.togglePin('brain-b');
      window.flow.setLibraryView('categories');
      window.flow.reorderPinned('brain-a','brain-b');
      await window.flow.togglePin('brain-c');
      await window.flow.select(null);
      await tick();
      check(window.flow.saving,'controls disabled while mutation pending');
      check(calls.filter(c=>c.method==='PUT').length===1,'same-tick overlap ignored');
      const count=calls.length;poll();await tick();
      check(calls.length===count,'poll does not start during mutation');
      releaseWrite();await mutation;await tick();
      check(window.flow.pinnedIds.join()==='brain-a,brain-b','mutation host readback');
      releaseRead();await stale;await tick();
      check(window.flow.pinnedIds.join()==='brain-a,brain-b','delayed stale read cannot overwrite mutation');
      check(!window.flow.saving,'lock released');
      delayWrite=false;
      await window.flow.togglePin('brain-c');await tick();
      check(window.flow.pinnedIds.join()==='brain-a,brain-b,brain-c','subsequent mutation preserves prior pins');
      return true;
    };
  `);
  execFileSync('bun', ['build', entry, '--target=browser', '--outfile', path.join(scratch, 'fixture.js'), '--define', 'process.env.NODE_ENV="development"'], { cwd: repo, stdio: 'pipe' });
  fs.writeFileSync(path.join(scratch, 'fixture.html'), '<div id="root"></div><script src="fixture.js"></script>');
  const child=spawn(require('electron'),[__filename,scratch],{stdio:'inherit',env:{...process.env,NODE_ENV:'development'}});
  const timeout=setTimeout(()=>{child.kill('SIGKILL');process.exitCode=1},30000);
  child.on('exit',code=>{clearTimeout(timeout);fs.rmSync(scratch,{recursive:true,force:true});process.exitCode=code===0?0:1});
  child.on('error',error=>{clearTimeout(timeout);console.error(error);process.exitCode=1});
} else {
  const {app,BrowserWindow}=require('electron');
  const scratch=process.argv[2];
  app.setPath('userData',path.join(scratch,'profile'));
  app.whenReady().then(async()=>{
    const win=new BrowserWindow({show:false,webPreferences:{sandbox:true}});
    try {
      await win.loadFile(path.join(scratch,'fixture.html'));
      assert.equal(await win.webContents.executeJavaScript('window.test()'),true);
      console.log('Brain mounted hook: stale readback, same-tick mutation lock, disabled saving state and polling guard passed.');
      win.destroy();app.exit(0);
    }catch(error){console.error(error);win.destroy();app.exit(1)}
  }).catch(error=>{console.error(error);app.exit(1)});
}
