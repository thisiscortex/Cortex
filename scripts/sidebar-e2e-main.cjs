const { app, BrowserWindow, ipcMain } = require('electron');
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const { createHash } = require('node:crypto');
const { createSessionOpenHost } = require('../electron/session-open-main');
const { createSidebarAgent } = require('../electron/sidebar-agent-main');
const scratch = process.env.CORTEX_E2E_ROOT, origin = process.env.CORTEX_E2E_ORIGIN;
app.setPath('userData', path.join(scratch, 'electron-profile'));
app.setPath('sessionData', path.join(scratch, 'electron-profile'));
app.on('window-all-closed', () => {});
const pause = ms => new Promise(resolve => setTimeout(resolve, ms));
let window, host, agent, client, pendingDraft = null;
const evaluate = source => Promise.race([window.webContents.executeJavaScript(source, true), pause(10000).then(() => { throw new Error('Renderer evaluation timed out'); })]);
async function wait(label, source, ms = 60_000) {
  console.log('wait:', label);
  const deadline = Date.now() + ms;
  while (Date.now() < deadline) { const result = await evaluate(source); if (result) return result; await pause(100); }
  throw new Error(`Timed out: ${label}; UI=${await evaluate('document.body.innerText.slice(-2200)')}`);
}
const steps = [];
const warnings = [];
async function tool(name, args) {
  console.log('tool:', name);
  const response = await client.callTool({ name, arguments: args });
  const value = response.structuredContent || JSON.parse(response.content[0].text);
  assert.ok(!response.isError && value.ok !== false, `${name}: ${JSON.stringify(value)}`); return value;
}
app.whenReady().then(async () => {
  try {
    window = new BrowserWindow({ show: false, width: 1320, height: 900, webPreferences: { preload: path.join(__dirname, '../electron/preload.js'), contextIsolation: true, sandbox: false, backgroundThrottling: false, additionalArguments: ['--app-product-id=cortex'] } });
    window.webContents.on('preload-error', (_event, _path, error) => console.error('preload-error', error));
    window.webContents.on('console-message', (_event, details, message) => { const value = typeof details === 'object' ? details.message : message; if (/Hydration failed/.test(value || '') && !warnings.length) warnings.push('React recovered from a hydration mismatch during the initial desktop dev mount.'); if (/sidebar|preload|Error|error/.test(value || '')) console.error('renderer', value); });
    agent = createSidebarAgent({ ipcMain, getMainWindow: () => window });
    ipcMain.handle('session-open:take-draft', event => { assert.equal(event.sender, window.webContents); const target = pendingDraft; pendingDraft = null; return target; });
    // Unrelated native surfaces are inert in this disposable feature harness.
    ipcMain.handle('chat-lock:status', () => []);
    ipcMain.handle('observability:event', () => true);
    ipcMain.handle('desktop-pet:set-activity', () => true);
    ipcMain.handle('html-preview:detect-archmap', () => ({ available: false }));
    ipcMain.handle('task-notifications:focused-attention', () => true);
    ipcMain.handle('task-notifications:permission-status', () => ({ status: 'unsupported' }));
    ipcMain.handle('pick-directory', () => path.join(scratch, 'ui-created'));
    host = createSessionOpenHost({ report: error => console.error('private-host', error), sidebar: command => agent.request(command), openWorkspace: async () => {}, openPopup: async () => {}, openDraft: async target => { pendingDraft = target; window.webContents.send('session-open:draft'); } });
    await host.start();
    await window.loadURL(origin);
    await wait('canonical fixture sidebar row', `[...document.querySelectorAll('.session-item')].some(row=>row.textContent.includes('Sidebar E2E session'))`);
    assert.ok(await evaluate(`!!window.claudeSessions?.sidebarAgent && !!window.claudeSessions?.sessionOpen`), 'Production preload must expose the sidebar and draft bridges');
    steps.push('Full Next app mounts fixture provider catalog with real preload and IPC');
    const projects = await (await fetch(`${origin}/api/projects?provider=codex`)).json();
    const source = projects.find(project => project.sessions.some(session => session.sessionId === process.env.CORTEX_E2E_SESSION));
    assert.ok(source, 'Fixture session must be in the actual provider catalog');
    const rollout = path.join(scratch, 'provider/codex/sessions/2026/10', `rollout-2026-10-23T10-00-00-${process.env.CORTEX_E2E_SESSION}.jsonl`);
    const hash = () => createHash('sha256').update(fs.readFileSync(rollout)).digest('hex');
    const before = hash();
    const { Client } = await import('@modelcontextprotocol/sdk/client/index.js');
    const { StdioClientTransport } = await import('@modelcontextprotocol/sdk/client/stdio.js');
    client = new Client({ name: 'sidebar-e2e', version: '1.0.0' });
    await client.connect(new StdioClientTransport({ command: process.execPath, args: [path.join(__dirname, 'cortex-mcp/server.mjs')], env: { ...process.env, ELECTRON_RUN_AS_NODE: '1', CORTEX_CAPABILITY_ORIGIN: origin, CORTEX_CAPABILITY: process.env.CORTEX_E2E_CAPABILITY, CORTEX_BROWSER_DEVTOOLS_APPROVAL_TURN_ID: process.env.CORTEX_E2E_TURN, CORTEX_BROWSER_AGENT_ACTIONS: '[]', CORTEX_LOCAL_LLM_AGENT_ENABLED: '0' }, stderr: 'pipe' }));
    const created = await tool('folder_create', { provider: 'codex', cwd: path.join(scratch, 'mcp-created'), name: 'E2E target' });
    const folderId = created.folder.id;
    await wait('MCP-created folder in sidebar', `document.querySelector('[data-sidebar-folder="${folderId}"]')`);
    assert.ok(fs.statSync(created.cwd).isDirectory());
    const listed = await tool('folder_list', { provider: 'codex' });
    assert.ok(listed.folders.some(folder => folder.id === folderId));
    steps.push('Real MCP stdio → authorized API → private HTTP → Electron IPC → persisted sidebar folder');
    await tool('session_draft_open', { provider: 'codex', folderId });
    await wait('draft directory', `!![...document.querySelectorAll('button[title]')].find(button => button.title === ${JSON.stringify(created.cwd)})`);
    steps.push('MCP opens new blank draft in the selected folder');
    const moved = await tool('session_move', { provider: 'codex', slug: source.slug, conversationId: process.env.CORTEX_E2E_SESSION, folderId });
    assert.equal(moved.workingDirectoryChanged, false);
    await wait('moved visible row', `document.querySelector('[data-sidebar-folder="${folderId}"]')?.textContent.includes('Sidebar E2E session')`);
    console.log('open-moved-row', await evaluate(`(() => { const row=[...document.querySelectorAll('[data-sidebar-folder="${folderId}"] .session-item')].find(row=>row.textContent.includes('Sidebar E2E session')); if(!row)throw new Error('Exact moved row missing'); const text=row.textContent; row.click(); return text; })()`));
    await wait('original transcript after move', `document.querySelector('#chat-body')?.textContent.includes('Sidebar E2E final answer')`);
    assert.equal(hash(), before);
    steps.push('Moved session opens its original transcript; provider file hash stays unchanged');
    console.log('active-cwd-before-new', await evaluate(`localStorage.getItem('cortex.last-active-working-directory')`));
    await evaluate(`document.dispatchEvent(new KeyboardEvent('keydown', {key:'n',metaKey:true,bubbles:true,cancelable:true}))`);
    await wait('new session inherits source cwd', `!![...document.querySelectorAll('button[title]')].find(button => button.title === ${JSON.stringify(path.join(scratch, 'source'))})`);
    steps.push('Cmd+N uses the last active session working directory after sidebar move');
    await tool('folder_rename', { provider: 'codex', folderId, name: 'E2E renamed' });
    await wait('renamed group', `document.querySelector('[data-sidebar-folder="${folderId}"]')?.textContent.includes('E2E renamed')`);
    await new Promise(resolve => { window.webContents.once('did-finish-load', resolve); window.reload(); });
    await wait('grouping persists after reload', `document.querySelector('[data-sidebar-folder="${folderId}"]')?.textContent.includes('Sidebar E2E session')`);
    steps.push('Rename and placement survive full renderer reload');
    await evaluate(`(() => { const from=[...document.querySelectorAll('[data-sidebar-folder="${folderId}"] .session-item')].find(row=>row.textContent.includes('Sidebar E2E session')), to=document.querySelector(${JSON.stringify(`[data-sidebar-folder="${source.slug}"] .project-label`)}), data=new DataTransfer(); from.dispatchEvent(new DragEvent('dragstart',{bubbles:true,dataTransfer:data})); to.dispatchEvent(new DragEvent('dragover',{bubbles:true,cancelable:true,dataTransfer:data})); to.dispatchEvent(new DragEvent('drop',{bubbles:true,cancelable:true,dataTransfer:data})); })()`);
    await wait('drag home', `document.querySelector(${JSON.stringify(`[data-sidebar-folder="${source.slug}"]`)})?.textContent.includes('Sidebar E2E session')`);
    assert.equal(hash(), before);
    steps.push('UI drag/drop moves the session home without changing provider data');
    await evaluate(`document.querySelector('.new-session-btn').dispatchEvent(new MouseEvent('contextmenu',{bubbles:true,cancelable:true,clientX:100,clientY:200}))`);
    await wait('right-click menu', `document.querySelector('.session-context-menu [role="menuitem"]')`);
    await evaluate(`document.querySelector('.session-context-menu [role="menuitem"]').click()`);
    await wait('native picker result draft', `!![...document.querySelectorAll('button[title]')].find(button => button.title === ${JSON.stringify(path.join(scratch, 'ui-created'))})`);
    steps.push('Right-click New session creates a folder draft through native picker IPC (picker result fixture)');
    const menuOptions = await evaluate(`(() => { const button=[...document.querySelectorAll('button[title]')].find(button=>button.title===${JSON.stringify(path.join(scratch, 'ui-created'))}); button.click(); return true; })()`);
    assert.ok(menuOptions);
    await wait('working-folder options', `document.querySelectorAll('[role="menuitem"]').length === 3`);
    await evaluate(`document.querySelectorAll('[role="menuitem"]')[2].click()`);
    await wait('default folder selection', `![...document.querySelectorAll('button[title]')].some(button=>button.title===${JSON.stringify(path.join(scratch, 'ui-created'))})`);
    await evaluate(`document.dispatchEvent(new KeyboardEvent('keydown', {key:'N',metaKey:true,shiftKey:true,bubbles:true,cancelable:true}))`);
    await wait('Cmd+Shift+N folder draft', `!![...document.querySelectorAll('button[title]')].find(button => button.title === ${JSON.stringify(path.join(scratch, 'ui-created'))})`);
    steps.push('Folder picker exposes three options, default clears cwd, and Cmd+Shift+N opens a folder draft');
    await tool('folder_remove', { provider: 'codex', folderId });
    await wait('group removed', `!document.querySelector('[data-sidebar-folder="${folderId}"]')`);
    assert.ok(fs.existsSync(created.cwd)); assert.equal(hash(), before);
    steps.push('Removing a group keeps its filesystem directory and transcript');
    const denied = await fetch(`${origin}/api/cortex-tools`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ tool: 'folder_list', arguments: { provider: 'codex' } }) });
    assert.equal(denied.status, 403);
    steps.push('Requests without active-turn capability are rejected');
    fs.writeFileSync(path.join(scratch, 'sidebar.png'), (await window.webContents.capturePage()).toPNG());
    fs.writeFileSync(path.join(scratch, 'result.json'), JSON.stringify({ ok: true, steps, warnings, transcriptUnchanged: hash() === before, limits: ['Disposable provider transcript and authorized-turn fixture; no paid provider turn.', 'Native folder-picker return is deterministic for automation.', 'Development runtime; packaged build not covered.'] }, null, 2));
  } catch (error) {
    if (window && !window.isDestroyed()) { try { fs.writeFileSync(path.join(scratch, 'failure.png'), (await window.webContents.capturePage()).toPNG()); } catch {} }
    fs.writeFileSync(path.join(scratch, 'result.json'), JSON.stringify({ ok: false, error: error.stack, steps, warnings }, null, 2));
    console.error(error.stack); process.exitCode = 1;
  } finally {
    await client?.close(); host?.dispose(); agent?.dispose(); window?.destroy(); app.exit(process.exitCode || 0);
  }
});
