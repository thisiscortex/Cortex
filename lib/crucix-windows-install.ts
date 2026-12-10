import fs from 'node:fs';
import { spawnSync } from 'node:child_process';
import { nativeCommand } from './native-command';
import { findNodeBin } from './paths';
import { runCommand } from './appstore/engine/run-command';

/** Native Windows preflight; never resolve bash.exe through WSL. */
export function windowsCrucixPreflight(port: number, minimumMajor: number): string {
  const env = { ...process.env, ELECTRON_RUN_AS_NODE: '1' };
  const probe = (command: string, args: string[]) => {
    try {
      const invocation = nativeCommand(command, args, env);
      return spawnSync(invocation.command, invocation.args, { env, encoding: 'utf8', windowsHide: true, timeout: 10_000 });
    } catch { return null; }
  };
  if (probe('git', ['--version'])?.status !== 0) return '__CORTEX_CRUCIX_GIT_MISSING__';
  const node = probe(findNodeBin(), ['--version']);
  if (node?.status !== 0) return '__CORTEX_CRUCIX_NODE_MISSING__';
  const version = (node.stdout || '').trim().replace(/^v/, '');
  if (Number(version.split('.')[0]) < minimumMajor) return `__CORTEX_CRUCIX_NODE_OLD__:${version}`;
  if (probe('npm', ['--version'])?.status !== 0) return '__CORTEX_CRUCIX_NPM_MISSING__';
  const check = probe(findNodeBin(), ['-e', `
    const net=require('net'),http=require('http'),port=Number(process.argv[1]);
    const server=net.createServer();server.once('error',()=>{
      const request=http.get({host:'127.0.0.1',port,path:'/api/health'},response=>{
        let body='';response.on('data',chunk=>body+=chunk);response.on('end',()=>{
          console.log(body.includes('"status"')?'__CORTEX_CRUCIX_OK__':'__CORTEX_CRUCIX_PORT_BUSY__:unknown');
        });
      });request.setTimeout(2000,()=>request.destroy());request.on('error',()=>console.log('__CORTEX_CRUCIX_PORT_BUSY__:unknown'));
    });server.listen(port,'127.0.0.1',()=>server.close(()=>console.log('__CORTEX_CRUCIX_OK__')));
  `, String(port)]);
  return check?.status === 0 ? check.stdout : '';
}

export async function installWindowsCrucix(
  root: string,
  repository: string,
  revision: string,
  log: (chunk: string) => void,
): Promise<void> {
  fs.mkdirSync(root, { recursive: true });
  const run = async (command: string, args: string[]) => {
    const result = await runCommand(command, args, { cwd: root, env: { ELECTRON_RUN_AS_NODE: '1' }, onOutput: (_stream, text) => log(text) });
    if (result.code !== 0) throw new Error((result.stderr || result.stdout || `${command} exited with ${result.code}`).trim().slice(-800));
    return result.stdout.trim();
  };
  log('[Cortex] Fetching Crucix.');
  if (!fs.existsSync(`${root}/.git`)) await run('git', ['init', '-q']);
  const remote = await run('git', ['remote']);
  if (!remote.split(/\r?\n/).includes('origin')) await run('git', ['remote', 'add', 'origin', repository]);
  else await run('git', ['remote', 'set-url', 'origin', repository]);
  await run('git', ['fetch', '--depth', '1', 'origin', revision]);
  await run('git', ['-c', 'core.autocrlf=false', 'reset', '--hard', 'FETCH_HEAD']);
  if (await run('git', ['rev-parse', 'HEAD']) !== revision) throw new Error('Crucix checkout did not match its pinned revision.');
  log(`[Cortex] Checked out ${revision}.`);
  log('[Cortex] Installing dependencies.');
  await run('npm', [fs.existsSync(`${root}/package-lock.json`) ? 'ci' : 'install', '--omit=dev', '--omit=optional', '--ignore-scripts']);
  log('[Cortex] Crucix installed.');
}
