const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawn, execFileSync } = require('node:child_process');
if (!process.versions.electron) {
  const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'cortex-brain-jobs-ui-'));
  const repo = path.resolve(__dirname, '..');
  fs.symlinkSync(path.join(repo, 'node_modules'), path.join(scratch, 'node_modules'), process.platform === 'win32' ? 'junction' : 'dir');
  const entry = path.join(scratch, 'fixture.tsx');
  fs.writeFileSync(entry, `
    import React from ${JSON.stringify(require.resolve('react'))};
    import {flushSync} from ${JSON.stringify(require.resolve('react-dom'))};
    import {createRoot as createReactRoot} from ${JSON.stringify(require.resolve('react-dom/client'))};
    import {NextIntlClientProvider} from 'next-intl';
    import messages from ${JSON.stringify(path.join(repo, 'messages/en.json'))};
    function createRoot(element) {
      const root = createReactRoot(element);
      return {
        render: children => root.render(<NextIntlClientProvider locale="en" messages={messages} timeZone="UTC">{children}</NextIntlClientProvider>),
        unmount: () => root.unmount(),
      };
    }
    import {useBrainBuilds} from ${JSON.stringify(path.join(repo, 'components/perspectives/useBrainBuilds.ts'))};
    import {PerspectiveManager} from ${JSON.stringify(path.join(repo, 'components/perspectives/PerspectiveManager.tsx'))};
    import {BrainBuildObserver} from ${JSON.stringify(path.join(repo, 'components/perspectives/BrainBuildObserver.tsx'))};
    import {PerspectiveController} from ${JSON.stringify(path.join(repo, 'components/perspectives/PerspectiveController.tsx'))};
    import {usePerspectiveAvatar} from ${JSON.stringify(path.join(repo, 'components/perspectives/PerspectiveAvatarContext.tsx'))};
    import {NativeViewOcclusionProvider} from ${JSON.stringify(path.join(repo, 'components/NativeViewOcclusion.tsx'))};
    const url='/api/session/fixture/session/perspective/builds?provider=codex';
    const timers=new Map();let nextTimer=0, rows=[{jobId:'mcp-job',source:'mcp',kind:'build',status:'running',phase:'fetching'}], calls=[], created=[], nextJob=0, failRead=false;
    window.setInterval=callback=>{const id=++nextTimer;timers.set(id,callback);return id};
    window.clearInterval=id=>timers.delete(id);
    Object.defineProperty(document,'visibilityState',{value:'visible'});
    window.fetch=async(target,init={})=>{
      if(target!==url)throw new Error('Unexpected route '+target);
      calls.push(init.method||'GET');
      if(init.method==='POST'){
        const args=JSON.parse(init.body);if(!args.requestId)throw new Error('requestId missing');
        const operation={jobId:'ui-job-'+(++nextJob),source:'ui',kind:'build',inputKind:args.kind,name:args.name,status:'queued',phase:'queued',...(args.videoIds?{progress:{total:args.videoIds.length,processed:0,succeeded:0,failed:0}}:{})};
        rows=[operation,...rows];return Response.json({operation},{status:202});
      }
      if(init.method==='PATCH'){
        const {jobId}=JSON.parse(init.body);rows=rows.map(row=>row.jobId===jobId?{...row,status:'cancelled'}:row);
        return Response.json({operation:rows.find(row=>row.jobId===jobId)});
      }
      if(failRead)return Response.json({error:'Build status unavailable.'},{status:503});
      return Response.json({operations:structuredClone(rows)});
    };
    let root;
    function Harness(){window.jobs=useBrainBuilds(url,async perspective=>{created.push(perspective.id)});return <div>Brain jobs fixture</div>}
    function BrainLauncher(){const brain=usePerspectiveAvatar();return <button onClick={event=>brain?.open(event.currentTarget)}>Open fixture Brain picker</button>}
    const renderController=(sessionId='session')=>root.render(<NativeViewOcclusionProvider><BrainBuildObserver/><PerspectiveController target={{provider:'codex',slug:'fixture',sessionId}} busy={false}><BrainLauncher/></PerspectiveController></NativeViewOcclusionProvider>);
    const mount=()=>{root=createRoot(document.getElementById('root'));root.render(<Harness/>)};mount();
    const tick=()=>new Promise(resolve=>setTimeout(resolve,30));
    const poll=async()=>{for(const callback of [...timers.values()])callback();await tick()};
    window.testLayout=async(theme,scale)=>{
      const check=(ok,message)=>{if(!ok)throw new Error(message)};
      document.documentElement.className=theme;
      document.documentElement.style.setProperty('--font-scale',String(scale));
      rows=[{jobId:'layout-one',requestId:'layout-one',source:'mcp',kind:'build',inputKind:'youtube-video',name:'YouTube progress with a long source name that wraps',status:'running',phase:'fetching',createdAt:1,updatedAt:1,progress:{total:4,processed:2,succeeded:1,failed:1}},
        {jobId:'layout-two',requestId:'layout-two',source:'ui',kind:'build',inputKind:'youtube',name:'Second concurrent YouTube build',status:'running',phase:'compiling',createdAt:1,updatedAt:1}];
      const updater=document.createElement('div');updater.className='update-popup';updater.textContent='App update fixture';
      updater.style.cssText='position:fixed;right:18px;bottom:18px;width:180px;height:90px;background:var(--cortex-surface-3);color:var(--cortex-text);border:1px solid var(--cortex-accent)';
      document.body.appendChild(updater);
      root=createRoot(document.getElementById('root'));
      renderController();
      for(let i=0;i<100&&!document.querySelector('[data-brain-build-popup]');i++)await tick();
      await tick();await tick();
      const popup=document.querySelector('[data-brain-build-popup]');
      check(popup,'two builds render popup');
      check(popup.querySelectorAll('[data-brain-build]').length===2,'both concurrent builds remain visible');
      const intersects=(a,b)=>a.left<b.right&&a.right>b.left&&a.top<b.bottom&&a.bottom>b.top;
      let rect=popup.getBoundingClientRect();
      check(!intersects(rect,updater.getBoundingClientRect()),'actual two-build stack avoids updater');
      check(rect.left>=-1&&rect.right<=innerWidth+1&&rect.top>=-1&&rect.bottom<=innerHeight+1,'popup remains within scaled viewport');
      check(matchMedia('(prefers-reduced-motion: reduce)').matches,'Electron uses real reduced-motion media preference');
      const indeterminate=popup.querySelector('[role="progressbar"]:not([aria-valuenow]) > div');
      check(indeterminate&&getComputedStyle(indeterminate).animationName==='none','reduced motion removes indeterminate animation');
      const host=document.createElement('div');host.setAttribute('data-native-view-host','');host.style.cssText='position:fixed;inset:0;pointer-events:none';document.body.appendChild(host);
      await tick();await tick();await tick();
      rect=popup.getBoundingClientRect();
      check(getComputedStyle(popup).display!=='none'&&rect.width>0&&rect.height>0,'full-width native host uses visible fallback');
      check(!intersects(rect,updater.getBoundingClientRect()),'fallback keeps updater clear');
      const result={theme,scale,width:innerWidth,height:innerHeight,popup:{left:rect.left,top:rect.top,width:rect.width,height:rect.height},builds:2,reducedMotion:true};
      window.cleanupLayout=async()=>{root.unmount();host.remove();updater.remove();await tick()};
      return result;
    };
    window.testBuildVisibility=async(scale=1)=>{
      document.documentElement.style.setProperty('--font-scale',String(scale));
      const check=(ok,message)=>{if(!ok)throw new Error(message)};
      rows=[];
      const library=Array.from({length:68},(_,index)=>({id:'library-'+index,name:'Library fixture '+index,summary:'Default Brain',revision:1,createdAt:'2026-01-01',updatedAt:'2026-01-01',sourceCount:1,categories:[],domains:[],builtIn:true}));
      function VisibilityHarness(){
        const jobs=useBrainBuilds(url,async()=>{});
        window.visibilityJobs=jobs;
        return <NativeViewOcclusionProvider><PerspectiveManager active={null} perspectives={library} libraryView="list" pinnedIds={[]} saving={false} loading={false} buildOperations={jobs.operations} buildPending={jobs.pending} buildStatusError={jobs.statusError} stateError={jobs.error} onBuild={jobs.start} onClose={()=>{}} onDelete={async()=>{}} onScanYoutube={async()=>{throw new Error('video-only source must not scan channel')}} onResolveYoutube={async()=>({kind:'video',videoUrl:'https://www.youtube.com/watch?v=abcdefghijk',video:{id:'abcdefghijk',title:'Visible build fixture',durationLabel:'2:00',publishedLabel:null,thumbnailUrl:null},channelId:'UC-fixture',channelName:'Fixture channel',channelUrl:'https://www.youtube.com/@fixture',channelAvatarUrl:null})} onSelect={async()=>{}} onReorderPinned={()=>{}} onTogglePin={async()=>{}} onUpdateAvatar={async()=>{}} onViewChange={()=>{}}/></NativeViewOcclusionProvider>
      }
      root=createRoot(document.getElementById('root'));root.render(<VisibilityHarness/>);await tick();await tick();
      check(document.body.textContent.includes('Library fixture 67'),'all 68 library entries are mounted');
      const input=document.querySelector('input[placeholder="Video URL, channel URL, or @handle"]');
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(input,'https://youtu.be/abcdefghijk');input.dispatchEvent(new Event('input',{bubbles:true}));await tick();
      const click=async(text)=>{const button=[...document.querySelectorAll('button')].find(button=>button.textContent.trim()===text);check(button&&!button.disabled,'enabled button: '+text);button.scrollIntoView({block:'nearest'});button.click();await tick();await tick()};
      await click('Scan');
      const category=document.querySelector('select');category.value=[...category.options].find(option=>option.value).value;category.dispatchEvent(new Event('change',{bubbles:true}));await tick();
      const confirm=document.querySelector('button[aria-label="Confirm sources and category"]');check(confirm&&!confirm.disabled,'source selection can be confirmed');confirm.click();await tick();
      const before=calls.filter(method=>method==='POST').length;
      await click('Build Brain');
      check(calls.filter(method=>method==='POST').length===before+1,'actual Build Brain click submits exactly one job');
      const operation=window.visibilityJobs.operations.find(operation=>operation.inputKind==='youtube-video');check(operation,'POST readback includes new YouTube job');
      const track=document.querySelector('[data-brain-build="'+operation.jobId+'"] [role="progressbar"]');check(track,'accepted job renders real progress track');
      const dialog=document.querySelector('dialog'),scroll=dialog.querySelector('section');
      const visible=()=>{const rect=track.getBoundingClientRect(),bounds=dialog.getBoundingClientRect();return rect.width>100&&rect.height>0&&rect.top>=bounds.top&&rect.bottom<=Math.min(bounds.bottom,innerHeight)};
      check(visible(),'progress bar has real width and is visible after Build with 68 Brains');
      if(scroll){scroll.scrollTop=scroll.scrollHeight;scroll.dispatchEvent(new Event('scroll'));await tick();check(visible(),'library scroll to bottom cannot hide progress');scroll.scrollTop=0;await tick();check(visible(),'library scroll to top cannot hide progress')}
      const rect=track.getBoundingClientRect();
      const result={library:68,postCount:1,barWidth:rect.width,barTop:rect.top,dialogHeight:dialog.getBoundingClientRect().height};
      root.unmount();await tick();return result;
    };
    window.test=async()=>{
      const check=(ok,message)=>{if(!ok)throw new Error(message)};
      for(let i=0;i<100&&!window.jobs?.operations.length;i++)await tick();
      check(window.jobs.operations[0].jobId==='mcp-job','MCP-started operation discovered');
      check(window.jobs.operations[0].phase==='fetching','shared phase visible');
      await window.jobs.cancel('mcp-job');await tick();
      check(window.jobs.operations[0].status==='cancelled','UI cancellation reads registry result');
      const started=await window.jobs.start({kind:'manual'});await tick();
      check(started.status==='queued','UI starts without waiting for compilation');
      const patches=calls.filter(method=>method==='PATCH').length;
      root.unmount();await tick();
      check(calls.filter(method=>method==='PATCH').length===patches,'unmount/reload never cancels server job');
      rows=rows.map(row=>row.jobId===started.jobId?{...row,status:'running',phase:'compiling'}:row);
      mount();await tick();await tick();
      check(window.jobs.operations.find(row=>row.jobId===started.jobId)?.phase==='compiling','reload discovers running job');
      rows=rows.map(row=>row.jobId===started.jobId?{...row,status:'completed',phase:'done',perspective:{id:'restored-brain'}}:row);
      await poll();check(created.length===0,'discovered/reloaded job never changes selection implicitly');
      const own=await window.jobs.start({kind:'manual'});await tick();
      rows=rows.map(row=>row.jobId===own.jobId?{...row,status:'completed',phase:'done',perspective:{id:'own-brain'}}:row);
      await poll();await poll();
      check(created.join()==='own-brain','only this mounted UI build auto-selects once');
      const rebuild=await window.jobs.start({action:'rebuild',id:'own-brain'},false);await tick();
      rows=rows.map(row=>row.jobId===rebuild.jobId?{...row,status:'completed',phase:'done',perspective:{id:'rebuilt-brain'}}:row);
      await poll();await poll();
      check(created.join()==='own-brain','editor rebuild completion never implicitly selects the result');
      failRead=true;await poll();
      check(window.jobs.statusError==='Build status unavailable.','status errors remain visible');
      check(window.jobs.operations.some(row=>row.jobId===rebuild.jobId),'failed read retains last known receipts');
      failRead=false;await poll();
      check(window.jobs.statusError===null,'successful read clears stale status');
      root.unmount();await tick();root=createRoot(document.getElementById('root'));
      root.render(<NativeViewOcclusionProvider><PerspectiveManager active={null} perspectives={[]} libraryView="list" pinnedIds={[]} saving={false} loading={true} stateError={null} onBuild={async()=>{throw new Error('build must stay disabled')}} onClose={()=>{}} onDelete={async()=>{}} onScanYoutube={async()=>{throw new Error('unused')}} onSelect={async()=>{}} onReorderPinned={()=>{}} onTogglePin={async()=>{}} onUpdateAvatar={async()=>{}} onViewChange={()=>{}}/></NativeViewOcclusionProvider>);
      await tick();await tick();
      check(document.body.textContent.includes('Loading Brains and session state'),'manager names pending load instead of an empty library');
      const buildButton=[...document.querySelectorAll('button')].find(button=>button.textContent==='Build Brain');
      check(buildButton?.disabled,'build disabled while manager is loading');
      root.unmount();await tick();
      rows=[{jobId:'youtube-progress',requestId:'youtube-progress',source:'mcp',kind:'build',inputKind:'youtube-video',name:'Progress fixture',status:'running',phase:'fetching',createdAt:1,updatedAt:1,progress:{total:4,processed:2,succeeded:1,failed:1}}];
      const buildsFetch=window.fetch;
      window.fetch=async(target,init={})=>{
        if(target===url)return buildsFetch(target,init);
        if(target==='/api/perspectives')return Response.json({perspectives:[]});
        if(target==='/api/perspectives/preferences')return Response.json({initialized:true,pinnedIds:[],view:'list'});
        if(target==='/api/session/fixture/session/perspective?provider=codex')return Response.json({perspective:null,timeline:[]});
        throw new Error('Unexpected Controller route '+target);
      };
      root=createRoot(document.getElementById('root'));
      renderController();
      for(let i=0;i<100&&!document.querySelector('[role="progressbar"]');i++)await tick();
      const progress=()=>document.querySelector('[role="progressbar"]');
      const clickText=async(text)=>{const button=[...document.querySelectorAll('button')].find(button=>button.textContent.trim()===text);check(button,'button exists: '+text);button.click();await tick();await tick()};
      check(progress()?.getAttribute('aria-valuenow')==='50','popup uses actual processed count');
      check(progress()?.getAttribute('aria-valuemax')==='100','popup uses selected total');
      const mutations=calls.filter(method=>method!=='GET').length;
      await clickText('Open fixture Brain picker');
      await clickText('Manage');
      check(document.querySelector('dialog[open]'),'real Manager opens');
      check(document.querySelector('dialog [role="progressbar"]')?.getAttribute('aria-valuenow')==='50','Manager shares popup counts');
      document.querySelector('button[aria-label="Close Brains"]').click();await tick();await tick();
      check(!document.querySelector('dialog[open]'),'closing Manager unmounts only dialog');
      check(progress()?.getAttribute('aria-valuenow')==='50','closing Manager reveals same progress');
      check(calls.filter(method=>method!=='GET').length===mutations,'open/close never starts or cancels a job');
      await clickText('Open Brains');
      check(document.querySelector('dialog[open]')&&!document.querySelector('[data-brain-build-popup]'),'popup opens Manager without duplicate popup');
      document.querySelector('dialog').dispatchEvent(new Event('cancel',{cancelable:true}));await tick();await tick();
      check(document.querySelector('[data-brain-build-popup]'),'Escape close restores popup');
      check(calls.filter(method=>method!=='GET').length===mutations,'popup Open does not restart or cancel job');
      rows=rows.map(row=>({...row,phase:'compiling'}));await poll();
      check(!progress()?.hasAttribute('aria-valuenow'),'compilation remains indeterminate');
      failRead=true;await poll();
      check(document.body.textContent.includes('Status unavailable.'),'popup reports stale read');
      check(document.body.textContent.includes('Progress fixture'),'stale read preserves popup');
      failRead=false;await poll();
      check(!document.body.textContent.includes('Status unavailable.'),'popup clears recovered stale read');
      rows=rows.map(row=>({...row,status:'failed',error:'No usable transcript.'}));await poll();
      check(document.body.textContent.includes('No usable transcript.'),'terminal failure remains visible');
      await clickText('Dismiss');await poll();
      check(!document.querySelector('[data-brain-build-popup]'),'dismissed terminal notification does not reappear on poll');
      rows=[{...rows[0],jobId:'youtube-cancelled',status:'cancelled',error:undefined}];await poll();
      check(document.body.textContent.includes('Cancelled'),'cancellation remains explicit');
      await clickText('Dismiss');
      rows=[{...rows[0],jobId:'youtube-completed',status:'completed',phase:'done',progress:{total:4,processed:4,succeeded:3,failed:1},perspective:{id:'finished',name:'Finished fixture',revision:1}}];await poll();
      check(progress()?.getAttribute('aria-valuenow')==='100','persisted completion displays complete bar');
      check(document.body.textContent.includes('4 / 4 videos processed')&&document.body.textContent.includes('1 failed'),'partial failure survives completion');
      await clickText('Open Brains');
      document.querySelector('button[aria-label="Close Brains"]').click();await tick();await tick();await poll();
      check(!document.querySelector('[data-brain-build-popup]'),'viewing terminal result acknowledges notification once');
      rows=[{...rows[0],jobId:'scope-active',status:'running',phase:'compiling',perspective:undefined}];await poll();
      check(document.querySelector('[data-brain-build="scope-active"]'),'active session job visible before switch');
      const originalFetch=window.fetch;let releaseOther,selectionWrites=0;
      window.fetch=async(target,init={})=>{
        if(init.method==='PUT'&&String(target).includes('/perspective?'))selectionWrites++;
        if(target==='/api/session/fixture/other/perspective/builds?provider=codex')return new Promise(resolve=>{releaseOther=resolve});
        if(target==='/api/session/fixture/other/perspective?provider=codex')return Response.json({perspective:null,timeline:[]});
        return originalFetch(target,init);
      };
      flushSync(()=>renderController('other'));
      check(document.querySelector('[data-brain-build="scope-active"]'),'global popup survives session switch');
      await tick();releaseOther?.(Response.json({operations:[]}));await tick();
      check(document.querySelector('[data-brain-build="scope-active"]'),'empty new session retains global progress from originating session');
      rows=rows.map(row=>({...row,phase:'fetching',progress:{total:4,processed:3,succeeded:2,failed:1}}));await poll();await tick();
      check(document.querySelector('[data-brain-build="scope-active"] [role="progressbar"]')?.getAttribute('aria-valuenow')==='75','global observer polls original session while another chat is selected');
      check(!document.querySelector('dialog[open]'),'background progress does not open Manager or alter selected chat');
      check(selectionWrites===0,'background observer never auto-selects Brain in another session');
      let opened=null;const activation=event=>{opened=event.detail};window.addEventListener('cortex:open-session',activation);
      await clickText('Open Brains');
      check(opened?.sessionId==='session'&&opened?.slug==='fixture'&&opened?.provider==='codex','global Open activates original owner session');
      window.removeEventListener('cortex:open-session',activation);
      renderController();await tick();await tick();
      check(document.querySelector('dialog[open] [data-brain-build="scope-active"]'),'returning to originating session consumes pending Manager open');
      document.querySelector('button[aria-label="Close Brains"]').click();await tick();
      window.fetch=originalFetch;
      root.unmount();await tick();
      return true;
    };
  `);
  execFileSync('bun', ['build', entry, '--target=browser', '--format=esm', '--outdir', scratch, '--define', 'process.env.NODE_ENV="development"'], { cwd: repo, stdio: 'pipe' });
  const globals = fs.readFileSync(path.join(repo, 'app/globals.css'), 'utf8');
  const themeTokens = [globals.match(/:root\s*\{[^}]*\}/)[0], globals.match(/html\.theme-light\s*\{[^}]*\}/)[0]].join('\n');
  fs.writeFileSync(path.join(scratch, 'fixture.html'), '<style>'+themeTokens+' *{box-sizing:border-box} body{margin:0;font-family:Arial,sans-serif;background:var(--cortex-bg);color:var(--cortex-text);zoom:var(--font-scale,1);width:calc(100vw / var(--font-scale,1));min-height:calc(100vh / var(--font-scale,1))}</style><link rel="stylesheet" href="fixture.css"><div id="root"></div><script type="module" src="fixture.js"></script>');
  const child = spawn(require('electron'), [__filename, scratch], { stdio: 'inherit', env: { ...process.env, NODE_ENV: 'development' } });
  const timeout = setTimeout(() => { child.kill('SIGKILL'); process.exitCode = 1; }, 30000);
  child.on('exit', code => { clearTimeout(timeout); fs.rmSync(scratch, { recursive: true, force: true }); process.exitCode = code === 0 ? 0 : 1; });
  child.on('error', error => { clearTimeout(timeout); console.error(error); process.exitCode = 1; });
} else {
  const { app, BrowserWindow } = require('electron');
  const scratch = process.argv[2];
  app.commandLine.appendSwitch('force-prefers-reduced-motion');
  app.setPath('userData', path.join(scratch, 'profile'));
  app.whenReady().then(async () => {
    const win = new BrowserWindow({ show: false, webPreferences: { sandbox: true } });
    win.webContents.on('console-message', event => { if (event.level === 'error') console.error(event.message); });
    try {
      await win.loadFile(path.join(scratch, 'fixture.html'));
      assert.equal(await win.webContents.executeJavaScript('window.test()'), true);
      win.setSize(700, 720);
      console.log('Brain Build visibility:', JSON.stringify(await win.webContents.executeJavaScript('window.testBuildVisibility()')));
      win.setSize(420, 720);
      console.log('Brain Build narrow visibility:', JSON.stringify(await win.webContents.executeJavaScript('window.testBuildVisibility(1.3)')));
      for (const [theme, scale, width] of [['theme-dark', 1, 1100], ['theme-light', 1.08, 700], ['theme-dark', 1.3, 420], ['theme-light', 1.3, 420]]) {
        win.setSize(width, 720);
        const result = await win.webContents.executeJavaScript('window.testLayout('+JSON.stringify(theme)+','+scale+')');
        if (process.env.CORTEX_BRAIN_PROGRESS_SCREENSHOTS_DIR) {
          fs.mkdirSync(process.env.CORTEX_BRAIN_PROGRESS_SCREENSHOTS_DIR, { recursive: true });
          const screenshot = await win.webContents.capturePage();
          fs.writeFileSync(path.join(process.env.CORTEX_BRAIN_PROGRESS_SCREENSHOTS_DIR, theme+'-'+width+'.png'), screenshot.toPNG());
        }
        console.log('Brain progress layout:', JSON.stringify(result));
        await win.webContents.executeJavaScript('window.cleanupLayout()');
      }
      console.log('Brain job renderer: MCP discovery, UI queue/cancel, reload recovery, phase/error recovery, actual Build visibility with 68 Brains, global cross-session progress/Open ownership, Manager/popup close/reopen, terminal dismissal and explicit selection behavior passed.');
      win.destroy(); app.exit(0);
    } catch (error) { console.error(error); win.destroy(); app.exit(1); }
  }).catch(error => { console.error(error); app.exit(1); });
}
