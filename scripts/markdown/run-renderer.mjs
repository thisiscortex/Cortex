import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import electron from 'electron';

// Isolated Electron renderer, never the user's running app or provider state.
const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'cortex-markdown-'));
const entry = process.argv[2] || 'scripts/markdown/renderer-harness.tsx';
const build = await Bun.build({
  entrypoints: [entry], outdir: scratch, target: 'browser', format: 'esm', minify: true,
  define: { 'process.env.NODE_ENV': '"production"' },
  plugins: [{ name: 'markdown-svg', setup(builder) {
    builder.onLoad({filter: /\.svg$/}, () => ({contents: "import React from 'react'; export default function Svg(props){return React.createElement('svg',props)}", loader: 'jsx'}));
  }}],
});
if (!build.success) throw new Error(build.logs.map(String).join('\n'));
const js = build.outputs.find(output => output.path.endsWith('.js'));
const css = build.outputs.find(output => output.path.endsWith('.css'));
const globalCss = fs.readFileSync('app/globals.css', 'utf8').replace(/^@import\s+['"]@xterm\/xterm\/css\/xterm\.css['"];?\s*/m, '');
fs.writeFileSync(path.join(scratch, 'globals.css'), globalCss);
fs.writeFileSync(path.join(scratch, 'index.html'), `<!doctype html><meta charset="utf-8"><link rel="stylesheet" href="globals.css">${css ? `<link rel="stylesheet" href="${path.basename(css.path)}">` : ''}<body><script type="module" src="${path.basename(js.path)}"></script>`);
let fixtureServer;
if (process.env.CORTEX_VISUALIZE_RUNTIME === '1') {
  const { assembleVisualization, FRAME_CSP, loadVisualizeKit } = await import('../../lib/visualize/kit.ts');
  const installedKit = loadVisualizeKit();
  // The carousel/bridge fixture has no Lucide icons. Its fallback must not wait
  // on an unrelated CDN request before the inline carousel runtime can execute.
  const runtimeKit = installedKit.fallback ? { ...installedKit, template: installedKit.template.replace('<script src="https://unpkg.com/lucide@0.468.0/dist/umd/lucide.min.js"></script>', '') } : installedKit;
  const fragment = fs.readFileSync('scripts/fixtures/visualize/brain-options.html', 'utf8');
  let widgetState = null;
  fixtureServer = Bun.serve({ hostname:'127.0.0.1', port:0, async fetch(request) {
    const url = new URL(request.url);
    if (url.pathname === '/api/visualize') return Response.json({id:'a'.repeat(64),stateKey:'b'.repeat(64)});
    if (url.pathname.endsWith('/state')) { if(request.method === 'PUT') widgetState=(await request.json()).state; return Response.json({state:widgetState,ok:true}); }
    if (url.pathname.startsWith('/api/visualize/')) return new Response(assembleVisualization(fragment,{theme:url.searchParams.get('theme'),state:widgetState},runtimeKit),{headers:{'Content-Type':'text/html','Content-Security-Policy':FRAME_CSP+"; frame-ancestors 'self'; sandbox allow-scripts"}});
    const target = path.join(scratch,url.pathname === '/' ? 'index.html' : path.basename(url.pathname));
    if (!fs.existsSync(target)) return new Response('Not found',{status:404});
    let body = fs.readFileSync(target);
    if (url.pathname === '/') body = Buffer.from(body.toString().replace('<body>', '<body><script>window.__visualizeRuntime=true</script>'));
    return new Response(body,{headers:{'Content-Type':target.endsWith('.html')?'text/html':target.endsWith('.css')?'text/css':'text/javascript'}});
  }});
}
if (process.env.CORTEX_WEB_ARTIFACT_RUNTIME === '1') {
  const { POST } = await import('../../app/api/web-artifacts/route.ts');
  const { GET } = await import('../../app/api/web-artifacts/[id]/route.ts');
  fixtureServer = Bun.serve({ hostname: '127.0.0.1', port: 0, async fetch(request) {
    const url = new URL(request.url);
    if (url.pathname === '/api/web-artifacts') return POST(request);
    if (url.pathname.startsWith('/api/web-artifacts/')) return GET(request, { params: Promise.resolve({ id: url.pathname.split('/').at(-1) }) });
    const target = path.join(scratch, url.pathname === '/' ? 'index.html' : path.basename(url.pathname));
    if (!fs.existsSync(target)) return new Response('Not found', { status: 404 });
    return new Response(fs.readFileSync(target), { headers: { 'Content-Type': target.endsWith('.html') ? 'text/html' : target.endsWith('.css') ? 'text/css' : 'text/javascript' } });
  } });
}
const resultFile = path.join(scratch, 'result.json');
fs.writeFileSync(path.join(scratch, 'main.cjs'), `
const { app, BrowserWindow } = require('electron');
const fs = require('node:fs');
const path = require('node:path');
const scratch = ${JSON.stringify(scratch)};
app.setPath('userData', path.join(scratch, 'user-data'));
app.setPath('sessionData', path.join(scratch, 'session-data'));
app.whenReady().then(async () => {
  const window = new BrowserWindow({
    show: process.env.CORTEX_MARKDOWN_VISIBLE === '1', width: 1000, height: 1000,
    webPreferences: { sandbox: true, contextIsolation: true, backgroundThrottling: false, partition: 'markdown-test' },
  });
  const errors = [];
  window.webContents.on('console-message', (_, level, message, line, source) => { if (level >= 2) errors.push({message,line,source}); });
  ${fixtureServer ? `await window.loadURL('http://127.0.0.1:${fixtureServer.port}/');` : `await window.loadFile(path.join(scratch, 'index.html'));`}
  for (let i = 0; i < 2400; i++) {
    const result = await window.webContents.executeJavaScript('window.__markdownResult || null');
    if (result) {
      ${process.env.CORTEX_VISUALIZE_RUNTIME === '1' ? `
      try {
        const child = window.webContents.mainFrame.frames.find(frame=>frame.url.includes('/api/visualize/'));
        if (!child) throw new Error('Missing live visualization frame: '+JSON.stringify(window.webContents.mainFrame.frames.map(frame=>frame.url)));
        await new Promise(resolve=>setTimeout(resolve,1000));
        const runtime = await child.executeJavaScript(\`(async()=>{
          const carousel=document.querySelector('.viz-carousel');
          if(!carousel || carousel.querySelectorAll('section').length!==3) throw Error('Carousel missing variants');
          const before=carousel.querySelector('section:not([hidden])').dataset.variant;
          const next=carousel.querySelector('.viz-carousel-next')
            || [...carousel.querySelectorAll('nav button')].find(button=>button.textContent.trim()==='Next')
            || carousel.querySelector(':scope > nav button:nth-of-type(2)');
          if(!next) throw Error('Carousel next control missing in installed/fallback kit');
          next.click();
          const after=carousel.querySelector('section:not([hidden])').dataset.variant;
          if(before===after) throw Error('Carousel did not switch');
          carousel.querySelector('section:not([hidden]) .send').click();
          if(!carousel.querySelector('section:not([hidden]) .newreply').textContent.trim()) throw Error('Send test did not update reply');
          await window.openai.setWidgetState({privateContent:{selection:2}});
          if(window.openai.widgetState.privateContent.selection!==2) throw Error('Widget state failed');
          return {before,after,state:true};
        })()\`);
        const height=await window.webContents.executeJavaScript('Number(document.querySelector("iframe").height)');
        if(height<=260) throw new Error('Auto-height did not grow');
        const viewportChecks=[];
        for(const theme of ['dark','light']) {
          window.setSize(320,900);
          await window.webContents.executeJavaScript('document.documentElement.classList.toggle("theme-light",'+(theme==='light')+')');
          await new Promise(resolve=>setTimeout(resolve,500));
          const live=window.webContents.mainFrame.frames.find(frame=>frame.url.includes('/api/visualize/'));
          const overflow=await window.webContents.executeJavaScript('document.documentElement.scrollWidth>innerWidth+1');
          if(overflow) throw Error('Horizontal page overflow at 320px '+theme);
          const activeTheme=await live.executeJavaScript('document.documentElement.dataset.theme');
          if(activeTheme!==theme) throw Error('Iframe theme mismatch '+activeTheme);
          const persisted=await live.executeJavaScript('window.openai.widgetState?.privateContent?.selection');
          if(persisted!==2) throw Error('Widget state did not survive theme reload');
          viewportChecks.push({theme,width:320,overflow:false,persisted:true});
        }
        result.runtime={...runtime,height,viewportChecks};
      } catch(error) { result.ok=false; result.error=String(error.stack||error); }
      ` : ''}
      fs.writeFileSync(path.join(scratch, 'result.json'), JSON.stringify({ ...result, consoleErrors: errors }));
      for (const theme of ['dark', 'light']) {
        await window.webContents.executeJavaScript('document.documentElement.classList.toggle("theme-light", ' + (theme === 'light') + ')');
        await new Promise(resolve => setTimeout(resolve, 50));
        const image = await window.webContents.capturePage();
        fs.writeFileSync(path.join(scratch, theme + '.png'), image.toPNG());
      }
      app.quit(); return;
    }
    await new Promise(resolve => setTimeout(resolve, 100));
  }
  fs.writeFileSync(path.join(scratch, 'result.json'), JSON.stringify({ ok: false, error: 'Renderer timed out', consoleErrors: errors }));
  app.exit(1);
});
`);
const proc = Bun.spawn([electron, path.join(scratch, 'main.cjs')], { stdout: 'pipe', stderr: 'pipe', env: process.env });
const code = await proc.exited;
fixtureServer?.stop(true);
const stderr = await new Response(proc.stderr).text();
console.log('Artifacts:', scratch);
if (!fs.existsSync(resultFile)) throw new Error(stderr);
const result = JSON.parse(fs.readFileSync(resultFile, 'utf8'));
console.log(JSON.stringify(result));
if (code !== 0 || !result.ok) process.exitCode = 1;
