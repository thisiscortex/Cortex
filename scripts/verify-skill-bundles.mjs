import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { installBundle, validateRecipe, mcpSmoke } from './mcp-creator/skills/mcp-creator/scripts/install-bundle.mjs';
import { removeBundle } from './mcp-creator/skills/mcp-creator/scripts/remove-bundle.mjs';

const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'cortex-bundles-'));
try {
  const home = path.join(scratch, 'home'), source = path.join(scratch, 'payload');
  fs.mkdirSync(source, { recursive: true });
  fs.writeFileSync(path.join(source, 'SKILL.md'), '---\nname: generic-clock\ndescription: Read a local clock.\n---\nUse mcp/server.mjs.');
  fs.mkdirSync(path.join(source, 'mcp'));
  fs.writeFileSync(path.join(source, 'mcp/server.mjs'), `import readline from 'node:readline';
readline.createInterface({input:process.stdin}).on('line',l=>{const q=JSON.parse(l);if(!q.id)return;const result=q.method==='initialize'?{protocolVersion:'2024-11-05',capabilities:{tools:{}},serverInfo:{name:'clock',version:'1'}}:q.method==='tools/list'?{tools:[{name:'now',inputSchema:{type:'object'}}]}:{content:[{type:'text',text:'clock-ready'}]};process.stdout.write(JSON.stringify({jsonrpc:'2.0',id:q.id,result})+'\\n')});`);
  const recipe = { version: 1, name: 'generic-clock', source, dependencies: [{name:'clock-runtime',probe:['clock-probe'],install:{[process.platform]:[['install-clock']]},uninstall:{[process.platform]:[['remove-clock']]}}], mcp:{argv:[process.execPath,'${ROOT}/mcp/server.mjs'],smoke:{name:'now',readOnly:true}} };
  let installed = false, installs = 0, adds = 0;
  let codex = [];
  const run = async argv => {
    if (argv[0] === 'clock-probe') return { ok: installed, output:'' };
    if (argv[0] === 'install-clock') { installed=true;installs++;return {ok:true,output:''}; }
    if (argv[0] === 'remove-clock') { installed=false;return {ok:true,output:''}; }
    const provider = argv[0] === 'agy' ? 'antigravity' : argv[0];
    if (provider==='codex' && argv[2]==='list') return {ok:true,output:JSON.stringify(codex)};
    const target=provider==='claude'?path.join(home,'.claude.json'):provider==='antigravity'?path.join(home,'.gemini/config/mcp_config.json'):path.join(home,'.config/muse/settings.json');
    let saved = {canary:true,mcpServers:{untouched:{command:'keep'}}}; try { saved=JSON.parse(fs.readFileSync(target)); } catch {}
    if(argv[2]==='remove') {
      if(provider==='codex')codex=codex.filter(e=>e.name!==argv[3]);
      else {delete saved.mcpServers[argv[3]];fs.writeFileSync(target,JSON.stringify(saved));}
      return {ok:true,output:''};
    }
    adds++;
    let name,entry;
    if(provider==='claude'){name=argv[3];entry=JSON.parse(argv[4]);}
    else {const i=argv.indexOf('--');name=provider==='antigravity'?argv[5]:argv[3];entry={command:argv[i+1],args:argv.slice(i+2)};}
    if(provider==='codex')codex.push({name,transport:entry});
    else {
      fs.mkdirSync(path.dirname(target),{recursive:true});
      saved.mcpServers[name]=entry;fs.writeFileSync(target,JSON.stringify(saved));
    }
    return {ok:true,output:''};
  };
  const options = {home,root:path.join(scratch,'managed'),env:{XDG_CONFIG_HOME:path.join(home,'.config'),CLAUDE_BIN:'claude',CODEX_BIN:'codex',AGY_BIN:'agy',MUSE_BIN:'muse'},run};
  await assert.rejects(() => installBundle({ ...recipe, name:'global-pip-check', dependencies:[{
    name:'global-python-package', probe:['missing-global-runtime'], install:{[process.platform]:[['pip','install','-r','${ROOT}/requirements.txt']]},
  }] }, { ...options, run: async argv => argv[0]==='missing-global-runtime' ? {ok:false,output:''} : run(argv) }), /needs uninstall steps/,
  'a ROOT requirements input must not misclassify a global install as managed');
  const result=await installBundle(recipe,options);
  assert.equal(result.status,'complete',JSON.stringify(result)); assert.equal(installs,1); assert.equal(adds,4);
  for(const state of Object.values(result.providers))assert(fs.existsSync(path.join(state.skillPath,'mcp/server.mjs')),'full payload, not SKILL-only');
  assert.deepEqual(result.mcp.tools,['now']);
  assert.equal((await installBundle(recipe,options)).status,'complete'); assert.equal(installs,1);assert.equal(adds,4,'retry does not re-register');
  assert.throws(()=>validateRecipe({...recipe,skillPath:'../escape'}));
  const claudeFile=path.join(home,'.claude.json');
  const config=JSON.parse(fs.readFileSync(claudeFile));config.mcpServers['generic-clock'].command='user-choice';fs.writeFileSync(claudeFile,JSON.stringify(config));
  const partial=await installBundle(recipe,options);assert.equal(partial.status,'partial');assert.equal(partial.providers.claude.status,'failed');
  assert.equal(JSON.parse(fs.readFileSync(claudeFile)).mcpServers['generic-clock'].command,'user-choice');
  assert.equal(JSON.parse(fs.readFileSync(claudeFile)).mcpServers.untouched.command,'keep');
  assert.equal((await removeBundle(recipe.name,options)).status,'partial','changed user MCP prevents destructive cleanup');
  const restored=JSON.parse(fs.readFileSync(claudeFile));restored.mcpServers[recipe.name].command=process.execPath;fs.writeFileSync(claudeFile,JSON.stringify(restored));
  await installBundle(recipe,options);
  const second={...recipe,name:'second-clock'};
  assert.equal((await installBundle(second,options)).status,'complete');
  const removed=await removeBundle(recipe.name,options);
  assert.equal(removed.status,'removed');assert.equal(removed.resources['clock-runtime'],'retained_shared');assert.equal(installed,true);
  assert.equal(fs.existsSync(result.release),false,'owned runtime/libraries are removed');
  const last=await removeBundle(second.name,options);assert.equal(last.status,'removed');assert.equal(installed,false,'last bundle removes its installed external dependency');
  assert.equal((await removeBundle(second.name,options)).status,'removed','removal is idempotent');
  assert.equal(JSON.parse(fs.readFileSync(claudeFile)).mcpServers.untouched.command,'keep');
  await assert.rejects(()=>mcpSmoke([process.execPath,path.join(source,'mcp/server.mjs')],source,process.env,{name:'missing'}),/absent/);
  console.log('Skill bundles PASS: payload/stdin MCP, dependency install/reprobe, four adapters, retry, conflict preservation, full removal, shared ownership transfer, last-owner cleanup and idempotent removal.');
} finally { fs.rmSync(scratch,{recursive:true,force:true}); }
