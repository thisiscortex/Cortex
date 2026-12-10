import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { listNativeAgentMcps, changeNativeAgentMcp } from '../lib/native-agent-mcp';
import { antigravityPersistentConfigText, assertAntigravityMcpConfigIdle } from '../lib/antigravity-mcp-config-lock';

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'native-management-'));
const originalHomedir = os.homedir;
const keys = ['AGY_BIN', 'MUSE_BIN', 'XDG_CONFIG_HOME'];
const prior = Object.fromEntries(keys.map(k => [k, process.env[k]]));
os.homedir = () => root;
process.env.XDG_CONFIG_HOME = path.join(root, '.config');
try {
  for (const runtime of ['antigravity', 'muse'] as const) {
    const config = path.join(root, runtime === 'muse' ? '.config/muse/settings.json' : '.gemini/config/mcp_config.json');
    fs.mkdirSync(path.dirname(config), { recursive: true });
    fs.writeFileSync(config, JSON.stringify({ unrelated: { keep: true }, mcpServers: { existing: { command: 'existing', env: { PRIVATE: 'secret' } } } }), { mode: 0o600 });
    const binary = path.join(root, runtime);
    process.env[runtime === 'muse' ? 'MUSE_BIN' : 'AGY_BIN'] = binary;
    const fixture = `#!${process.execPath}
const fs=require('node:fs'), args=process.argv.slice(2), file=${JSON.stringify(config)};
const config=JSON.parse(fs.readFileSync(file));
if(args[0]!=='mcp') process.exit(2);
if(args[1]==='remove') delete config.mcpServers[args[2]];
else if(args[1]==='add-json') { if(args[4]!=='--user') process.exit(3);config.mcpServers[args[2]]=JSON.parse(args[3]); }
else if(args[2]==='--type'&&args[3]==='http')config.mcpServers[args[4]]={serverUrl:args[5]};
else {
  if(args[2]!=='--type'||args[3]!=='stdio') process.exit(4);
  let i=4,env={};while(args[i]==='--env'){const p=args[i+1],j=p.indexOf('=');env[p.slice(0,j)]=p.slice(j+1);i+=2;}
  if(args[i+1]!=='--')process.exit(5);
  config.mcpServers[args[i]]={command:args[i+2],args:args.slice(i+3),env};
}
fs.writeFileSync(file,JSON.stringify(config));
`;
    fs.writeFileSync(binary, fixture, { mode: 0o755 });
    const input = { name: 'test-server', transport: 'stdio' as const, command: '/path with spaces/node', args: ['space value'], env: { TOKEN: 'secret=a=b' } };
    const add = () => changeNativeAgentMcp(runtime, { add: input });
    const remove = () => changeNativeAgentMcp(runtime, { remove: input.name });
    if (runtime === 'antigravity') {
      const { withTemporaryCortexMcps } = await import('../lib/antigravity-cli-runner');
      const spec = { nodeBin: 'node', args: ['temporary'], env: { SECRET: 'temporary-bearer' } } as any;
      await assert.rejects(withTemporaryCortexMcps(
        null, null, null, null, null, null, null, null, null, null, spec, [], async () => {
        const temporary = fs.readFileSync(config);
        assert.match(temporary.toString(), /temporary-bearer/);
        add();
        assert.deepEqual(fs.readFileSync(config), temporary, 'active runtime must remain byte-identical');
        assert.ok(listNativeAgentMcps(runtime).some(s => s.name === input.name), 'list reads persistent baseline during active turn');
        assert.doesNotMatch(antigravityPersistentConfigText()!, /temporary-bearer/);
        assert.throws(add, /already exists/);
        assert.deepEqual(fs.readFileSync(config), temporary, 'failed mutation restores active runtime');
        throw new Error('simulate turn failure or Stop');
      }), /simulate turn failure/);
      assertAntigravityMcpConfigIdle();
      assert.equal(antigravityPersistentConfigText(), null);
      assert.doesNotMatch(fs.readFileSync(config, 'utf8'), /temporary-bearer/);
    } else add();
    assert.ok(listNativeAgentMcps(runtime).some(s => s.name === input.name));
    assert.doesNotMatch(JSON.stringify(listNativeAgentMcps(runtime)), /secret|TOKEN|PRIVATE/);
    assert.equal(JSON.parse(fs.readFileSync(config,'utf8')).unrelated.keep, true);
    if (runtime === 'antigravity') {
      const { withTemporaryCortexMcps } = await import('../lib/antigravity-cli-runner');
      await withTemporaryCortexMcps(
        null, null, null, null, null, null, null, null, null, null, null, [], async () => {
        const temporary = fs.readFileSync(config);
        remove();
        assert.deepEqual(fs.readFileSync(config), temporary);
        assert.ok(!listNativeAgentMcps(runtime).some(s => s.name === input.name));
      });
    } else remove();
    assert.deepEqual(listNativeAgentMcps(runtime).map(s=>s.name), ['existing']);
    changeNativeAgentMcp(runtime, {add:{name:'http-test',transport:'http',url:'https://example.test/mcp'}});
    assert.equal(listNativeAgentMcps(runtime).find(s=>s.name==='http-test')?.transport,'http');
    changeNativeAgentMcp(runtime,{remove:'http-test'});
    fs.writeFileSync(binary, `#!${process.execPath}\nconsole.error('private-token');process.exit(1);\n`);
    assert.throws(add, e => e instanceof Error && !e.message.includes('private-token'));
  }
  console.log('PASS: native Antigravity/Muse CLI argv/readback, isolated inventories, temporary bearer preservation and persistent add after failed turn; add/remove and sanitized failures');
} finally {
  os.homedir = originalHomedir;
  for(const key of keys) { if(prior[key] === undefined) delete process.env[key]; else process.env[key] = prior[key]; }
  fs.rmSync(root,{recursive:true,force:true});
}
