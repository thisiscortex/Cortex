import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { parseVisualizeDirective } from '../lib/visualize/parse';
import { visualizeDirectory, visualizeGuidance, visualizeGuidanceEnabled, visualizeSkillInstalled, withVisualizeGuidance } from '../lib/visualize/guidance';

const directive = (value: unknown) => `visualize${JSON.stringify(value)}`;
assert.deepEqual(parseVisualizeDirective(directive({path:'/project/chart.html'})), {value:{path:'/project/chart.html',mode:'regular'}});
assert.deepEqual(parseVisualizeDirective(`  ${directive({path:'/project/chart.html',mode:'wide',title:'Chart',unknown:true})}\r\n`), {value:{path:'/project/chart.html',mode:'wide',title:'Chart'}});
assert.equal(parseVisualizeDirective(directive({path:'/project/chart.html',mode:'other'}))?.value?.mode, 'regular');
// Streamdown keys its processor cache on plugin names; minified builds lose them.
{
  const { assistantMarkdownPlugins, userMarkdownPlugins } = await import('../components/markdown/markdownPlugins');
  const key = (list: readonly unknown[]) => list.map((plugin) => (plugin as { name?: string }).name).join(',');
  assert.equal(assistantMarkdownPlugins.at(-1)?.name, 'cortexVisualizeDirective');
  assert.equal(userMarkdownPlugins.at(-1)?.name, 'cortexSlashCommand');
  assert.notEqual(key(assistantMarkdownPlugins), key(userMarkdownPlugins), 'assistant and user plugin lists must not share a Streamdown cache key');
}
// The packaged app loads 127.0.0.1 while standalone Next reports localhost.
{
  const { visualizeRequestAllowed } = await import('../lib/visualize/origin');
  const req = (origin?: string) => new Request('http://localhost:32970/api/visualize', { method: 'POST', headers: origin ? { origin } : {} });
  assert.equal(visualizeRequestAllowed(req()), true);
  assert.equal(visualizeRequestAllowed(req('http://127.0.0.1:32970')), true, 'app window origin must be allowed');
  assert.equal(visualizeRequestAllowed(req('http://localhost:32970')), true);
  assert.equal(visualizeRequestAllowed(req('http://127.0.0.1:9999')), false, 'other port is cross-origin');
  assert.equal(visualizeRequestAllowed(req('https://evil.example')), false);
  assert.equal(visualizeRequestAllowed(req('null')), false);
}
// The open-in-browser icon opens the app's own page through the window-open handler: Cortex Browser.
{
  const { resolveWindowOpenTarget } = await import('../electron/external-link-routing.js');
  assert.equal(resolveWindowOpenTarget(`http://127.0.0.1:32970/api/visualize/${'a'.repeat(64)}?mode=wide`, { internalBrowserAvailable: true }), 'internal');
}
// Codex's real output wraps the reference in OpenAI entity markers (U+E200 … U+E202 … U+E201).
assert.deepEqual(parseVisualizeDirective('visualize{"path":"/private/tmp/x/three-values.html"}'), {value:{path:'/private/tmp/x/three-values.html',mode:'regular'}});
assert.equal(parseVisualizeDirective('visualize{"path":"/x.html"} trailing'), null);
for (const line of ['visualize{bad}',directive({}),directive({path:'relative.html'}),directive({path:'/x.html',title:'x'.repeat(251)})]) assert.ok(parseVisualizeDirective(line)?.error, line);
for (const line of ['See visualize{"path":"/x.html"}', '`visualize{"path":"/x.html"}`','```\nvisualize{"path":"/x.html"}\n```','visualize{"path":"/a.html"}\nvisualize{"path":"/b.html"}']) assert.equal(parseVisualizeDirective(line),null,line);
console.log('ok - visualization directive contract');

const { resolveVisualizePath, validateFragment, MAX_FRAGMENT_BYTES } = await import('../lib/visualize/resolve');
const { registerVisualization, readSnapshot, visualizationStateKey, validStateReference } = await import('../lib/visualize/snapshot');
const { validateWidgetState, readWidgetState, writeWidgetState } = await import('../lib/visualize/state');
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'cortex-visualize-'));
try {
  const sourceRoot = path.join(root, 'sources');
  const cache = path.join(root, 'cache');
  fs.mkdirSync(sourceRoot);
  const source = path.join(sourceRoot,'chart.html');
  fs.writeFileSync(source,'<section>First</section>');
  assert.equal(resolveVisualizePath(source,[sourceRoot]),fs.realpathSync(source));
  assert.throws(() => resolveVisualizePath('relative.html',[sourceRoot]));
  assert.throws(() => resolveVisualizePath('/etc/passwd',[sourceRoot]));
  assert.throws(() => resolveVisualizePath(path.join(root, 'missing.html')), /not found/, 'missing OS-temp file is not-found, not forbidden');
  if (process.platform !== 'win32') {
    assert.throws(() => resolveVisualizePath('/tmp/visualize-policy-fixture.html'), /not found/, 'missing shared /tmp file is not-found, not forbidden');
  }
  assert.throws(() => resolveVisualizePath('/etc/hosts.html'), process.platform === 'win32' ? /home folder or / : /home folder, .* or \/tmp/);
  fs.writeFileSync(path.join(root,'outside.html'),'<p>outside</p>');
  const link = path.join(sourceRoot, process.platform === 'win32' ? 'escape' : 'escape.html');
  // Junctions exercise canonical escape rejection on Windows without requiring
  // the administrator-only file-symlink privilege.
  fs.symlinkSync(process.platform === 'win32' ? root : path.join(root,'outside.html'), link, process.platform === 'win32' ? 'junction' : 'file');
  assert.throws(() => resolveVisualizePath(process.platform === 'win32' ? path.join(link, 'outside.html') : link,[sourceRoot]));
  const text = path.join(sourceRoot,'chart.txt');
  fs.writeFileSync(text,'text');
  assert.throws(() => resolveVisualizePath(text,[sourceRoot]));
  const huge = path.join(sourceRoot,'huge.html');
  fs.writeFileSync(huge,'x'.repeat(MAX_FRAGMENT_BYTES+1));
  assert.throws(() => resolveVisualizePath(huge,[sourceRoot]));
  for (const html of ['<!doctype html><p>x</p>','<html>x</html>','<head></head>','<body>x</body>']) assert.throws(() => validateFragment(html));
  validateFragment('<script>const example="<body>";</script><section>valid</section>');
  const id = registerVisualization(source,'message-one',cache,[sourceRoot]);
  assert.equal(registerVisualization(source,'message-two',cache,[sourceRoot]),id,'identical bytes share snapshot');
  fs.writeFileSync(source,'<section>Second</section>');
  assert.equal(registerVisualization(source,'message-one',cache,[sourceRoot]),id,'existing message retains first registration');
  const updated = registerVisualization(source,'message-three',cache,[sourceRoot]);
  assert.notEqual(updated,id);
  assert.equal(readSnapshot(id,cache),'<section>First</section>');
  fs.unlinkSync(source);
  assert.equal(registerVisualization(source,'message-one',cache,[sourceRoot]),id,'reopening survives deleted source');
  assert.equal(readSnapshot('../escape',cache),null);
  assert.equal(readSnapshot('f'.repeat(64),cache),null);
  assert.throws(() => validateWidgetState([]));
  assert.throws(() => validateWidgetState({privateContent:'x'.repeat(16*1024)}));
  assert.throws(() => validateWidgetState({imageIds:['unsupported']}));
  const firstState = visualizationStateKey(source,'message-one');
  const secondState = visualizationStateKey(source,'message-two');
  assert.notEqual(firstState,secondState,'state stays isolated for identical fragment bytes in different messages');
  assert.equal(validStateReference(id,firstState,cache),true);
  writeWidgetState(firstState,{privateContent:{selection:1}},cache);
  assert.equal(readWidgetState(secondState,cache),null);
  assert.deepEqual(readWidgetState(firstState,cache),{modelContent:null,privateContent:{selection:1}});
  console.log('ok - canonical paths, fragment limits, immutable snapshots, bounded widget state');
} finally { fs.rmSync(root,{recursive:true,force:true}); }

const { loadVisualizeKit, assembleVisualization, FRAME_CSP } = await import('../lib/visualize/kit');
const { CODEX_HOME_DIR } = await import('../lib/paths');
const { spawnSync } = await import('node:child_process');
const { GET } = await import('../app/api/visualize/[id]/route');
const kitRoot = fs.mkdtempSync(path.join(os.tmpdir(),'cortex-viz-kit-'));
try {
  const fallback = loadVisualizeKit(kitRoot);
  assert.equal(fallback.fallback,true);
  const badVersion = path.join(kitRoot,'plugins/cache/openai-curated-remote/visualize/9.9.9');
  fs.mkdirSync(badVersion,{recursive:true});
  fs.writeFileSync(path.join(badVersion,'integrity.json'),JSON.stringify({files:[{path:'skills/visualize/assets/visualize.css',sha256:'bad'}]}));
  assert.equal(loadVisualizeKit(kitRoot).fallback,true,'invalid integrity must fall back');
  const wrapped = assembleVisualization('<p>VISIBLE_MARKER</p>',{theme:'light',mode:'wide',state:{privateContent:'</script><script>evil()</script>'}},fallback);
  assert.ok(wrapped.includes("type:'cortex-visualize-hover'") && wrapped.includes('window.parent===window)return'), 'frame must report hover to its host and stay inert standalone');
  assert.match(wrapped,/data-theme="light"/);
  assert.match(wrapped,/max-width:1024px/);
  assert.match(wrapped,/VISIBLE_MARKER/);
  assert.ok(!wrapped.includes('"privateContent":"</script>'),'state must not escape JSON script');
  const unknown = await GET(new Request('http://localhost/api/visualize/unknown'),{params:Promise.resolve({id:'f'.repeat(64)})});
  assert.equal(unknown.status,404);
  const installed = loadVisualizeKit();
  if (!installed.fallback) {
    const plugin = path.join(CODEX_HOME_DIR,'plugins/cache/openai-curated-remote/visualize',installed.version);
    const render = path.join(plugin,'skills/visualize/scripts/render.py');
    // Windows' python3 can be a Store execution alias even when CPython is
    // installed as python.exe. Keep the POSIX command unchanged.
    const python = process.platform === 'win32' ? 'python' : 'python3';
    const extracted = spawnSync(python,['-c','import runpy,sys; print(runpy.run_path(sys.argv[1])["_FRAME_CSP"])',render],{encoding:'utf8',timeout:15_000});
    assert.equal(extracted.status,0,extracted.stderr);
    assert.equal(FRAME_CSP,extracted.stdout.trim(),'CSP must match verified installed render.py');
    const renderer = fs.readFileSync('components/visualize/VisualizeFrame.tsx','utf8');
    const emitted = [...installed.bridge.matchAll(/postToHost\("([^"]+)"/g)].map(match=>match[1]);
    for (const type of new Set(emitted)) assert.ok(renderer.includes(`'${type}'`),`Unhandled installed bridge message: ${type}`);
    console.log(`ok - installed kit ${installed.version}: integrity, CSP and bridge coverage`);
  } else console.log('ok - fallback kit (installed kit unavailable; installed CSP/bridge probe skipped)');
} finally { fs.rmSync(kitRoot,{recursive:true,force:true}); }

// Codex is told the actual platform's writable roots; POSIX also accepts /tmp.
{
  const sampleTemp = process.platform === 'win32' ? 'C:\\Users\\QA\\Temp' : '/var/folders/xx/T';
  const guidance = visualizeGuidance(sampleTemp);
  assert.ok(guidance.includes(path.join(sampleTemp, 'cortex-visualize', '<title>.html')), 'guidance must name the exact folder');
  if (process.platform === 'win32') {
    assert.ok(guidance.includes('use a folder under the user\'s home directory'), 'Windows fallback must stay in an allowed root');
    assert.ok(!guidance.includes('/tmp'), 'Windows must not advertise the POSIX-only root');
  } else assert.ok(guidance.includes('use /tmp'), 'POSIX guidance must retain /tmp as the fallback');
  assert.equal(visualizeDirectory(sampleTemp), path.join(sampleTemp, 'cortex-visualize'));
  assert.equal(withVisualizeGuidance('', '/t').startsWith('Cortex visualizations:'), true);
  assert.ok(withVisualizeGuidance('base', '/t').startsWith('base\n\nCortex visualizations:'));
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'cortex-viz-guidance-'));
  try {
    assert.equal(visualizeSkillInstalled(home), false, 'no plugin, no guidance');
    fs.mkdirSync(path.join(home, 'plugins/cache/openai-curated-remote/visualize/1.0.0'), { recursive: true });
    assert.equal(visualizeSkillInstalled(home), true);
    assert.equal(visualizeGuidanceEnabled(home), true);
    process.env.CORTEX_VISUALIZE_GUIDANCE = '0';
    try { assert.equal(visualizeGuidanceEnabled(home), false, 'kill switch must disable guidance'); } finally { delete process.env.CORTEX_VISUALIZE_GUIDANCE; }
    const rendered = path.join(visualizeDirectory(), 'verify-guidance.html');
    fs.mkdirSync(path.dirname(rendered), { recursive: true });
    fs.writeFileSync(rendered, '<div>ok</div>');
    try {
      assert.ok(resolveVisualizePath(rendered).endsWith('verify-guidance.html'), 'the advertised folder must render');
    } finally { fs.rmSync(rendered, { force: true }); }
    // Codex often writes to /tmp; a user-owned fragment there renders, under both spellings.
    if (process.platform !== 'win32') {
      const tmpDir = fs.mkdtempSync('/tmp/cortex-viz-verify-');
      try {
        const tmpFile = path.join(tmpDir, 'chart.html');
        fs.writeFileSync(tmpFile, '<div>tmp</div>');
        assert.equal(resolveVisualizePath(tmpFile), fs.realpathSync(tmpFile), '/tmp fragment must render');
        assert.equal(resolveVisualizePath(fs.realpathSync(tmpFile)), fs.realpathSync(tmpFile), '/private/tmp spelling must render');
        const outside = path.join(tmpDir, 'escape.html');
        fs.symlinkSync('/etc/hosts', outside);
        assert.throws(() => resolveVisualizePath(outside), 'a /tmp symlink out of the roots must not render');
      } finally { fs.rmSync(tmpDir, { recursive: true, force: true }); }
      if (fs.existsSync('/etc/hosts')) {
        // A root-owned file proves the owner check without needing a second user.
        const rootOwned = fs.readdirSync('/private/tmp').map((name) => path.join('/private/tmp', name))
          .find((file) => { try { const s = fs.statSync(file); return s.isFile() && file.endsWith('.html') && s.uid !== process.getuid?.(); } catch { return false; } });
        if (rootOwned) assert.throws(() => resolveVisualizePath(rootOwned), /owned by you/);
      }
    }
  } finally { fs.rmSync(home, { recursive: true, force: true }); }
  console.log('ok - Codex visualize guidance and path rejection message');
}
console.log('verify:visualize OK');
