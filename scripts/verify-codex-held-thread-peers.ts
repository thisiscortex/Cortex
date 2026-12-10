import assert from 'node:assert/strict';
import { spawn, type ChildProcess } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { codexHeldThreadPeerDir, requestPeerReleaseOfCodexThread } from '../lib/engines/codex-held-thread-peers';

// A second "Cortex instance": a child process that holds one thread on a fake
// app-server client with the given number of background terminals.
const HOLDER_SOURCE = `
import { holdCodexThread } from ${JSON.stringify(path.resolve('lib/engines/codex-held-threads.ts'))};
const [threadId, terminals] = process.argv.slice(2);
let exit;
const exited = new Promise((resolve) => { exit = resolve; });
const client = {
  isAlive: () => true,
  request: async () => ({ data: Array.from({ length: Number(terminals) }, () => ({})) }),
  whenExited: () => exited,
  emergencyKillProcessTreeSync: () => {},
};
const held = await holdCodexThread(threadId, { client }, async () => {
  console.log('terminated');
  exit();
}, { idle: true });
console.log(held ? 'held' : 'not-held');
setInterval(() => {}, 1000);
`;

const holderScript = path.join(codexHeldThreadPeerDir(), `verify-holder-${process.pid}.ts`);
fs.mkdirSync(path.dirname(holderScript), { recursive: true });
fs.writeFileSync(holderScript, HOLDER_SOURCE);

function startHolder(threadId: string, terminals: number): Promise<{ child: ChildProcess; output: () => string }> {
  const child = spawn(process.execPath, [holderScript, threadId, String(terminals)], { stdio: ['ignore', 'pipe', 'pipe'] });
  let output = '';
  child.stdout!.on('data', (chunk) => { output += chunk; });
  child.stderr!.on('data', (chunk) => { output += chunk; });
  return new Promise((resolve, reject) => {
    const started = Date.now();
    const check = setInterval(() => {
      if (/held|not-held/.test(output)) {
        clearInterval(check);
        resolve({ child, output: () => output });
      } else if (Date.now() - started > 10_000) {
        clearInterval(check);
        reject(new Error(`holder did not start: ${output}`));
      }
    }, 20);
  });
}

const markers = (threadId: string) => fs.readdirSync(codexHeldThreadPeerDir())
  .filter((name) => name.startsWith(`${threadId}.`) && name.endsWith('.held'));

try {
  // An idle holder yields its thread to the peer that asks.
  {
    const threadId = randomUUID();
    const holder = await startHolder(threadId, 0);
    assert.match(holder.output(), /\bheld\b/);
    assert.equal(markers(threadId).length, 1, 'a held thread must be marked for peers');
    assert.equal(await requestPeerReleaseOfCodexThread(threadId), true, 'an idle holder must yield');
    assert.match(holder.output(), /terminated/);
    assert.equal(markers(threadId).length, 0);
    holder.child.kill();
  }

  // A holder whose thread still runs background terminals keeps it.
  {
    const threadId = randomUUID();
    const holder = await startHolder(threadId, 1);
    assert.equal(await requestPeerReleaseOfCodexThread(threadId, 3_000), false, 'terminals must not be killed for a peer');
    assert.doesNotMatch(holder.output(), /terminated/);
    assert.equal(markers(threadId).length, 1);
    holder.child.kill();
    // A killed instance leaves its marker; peers skip it once the pid is gone.
    for (const name of markers(threadId)) fs.rmSync(path.join(codexHeldThreadPeerDir(), name), { force: true });
  }

  // No peer, or only a dead one: nothing to wait for, and the stale marker goes.
  {
    const threadId = randomUUID();
    assert.equal(await requestPeerReleaseOfCodexThread(threadId), false);
    const stale = path.join(codexHeldThreadPeerDir(), `${threadId}.999999.held`);
    fs.writeFileSync(stale, '');
    assert.equal(await requestPeerReleaseOfCodexThread(threadId), false);
    assert.equal(fs.existsSync(stale), false, 'a dead instance\'s marker must be removed');
  }

  // A malformed thread id never becomes a path.
  assert.equal(await requestPeerReleaseOfCodexThread('../../etc'), false);

  console.log('Codex held-thread peer verification passed.');
} finally {
  fs.rmSync(holderScript, { force: true });
}
