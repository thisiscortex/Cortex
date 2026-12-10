// Child process for verify-archive-cleanup.ts: plays an installer or a sweeper
// against a shared download directory so the lease protocol is exercised across
// real processes, not just inside one event loop.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { acquireDirLease } from '../../lib/appstore/archive-lease';
import { sweepArchives } from '../../lib/appstore/archive-sweeper';

const [mode, ...args] = process.argv.slice(2);
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

async function install(dir: string, name: string, payloadFile: string, holdMs: number): Promise<void> {
  const target = path.join(dir, name);
  const payload = fs.readFileSync(payloadFile);
  const lease = await acquireDirLease(dir);
  let failure: string | null = null;
  try {
    // "Download": atomic publish, so a reader never sees half a file.
    if (!fs.existsSync(target)) {
      const tmp = path.join(dir, `.${name}.${process.pid}.${crypto.randomUUID()}.part`);
      fs.writeFileSync(tmp, payload);
      fs.renameSync(tmp, target);
    }
    // "Extract": re-open by NAME every slice, so a deletion mid-way is an ENOENT.
    const slices = 20;
    for (let i = 0; i < slices; i += 1) {
      const fd = fs.openSync(target, 'r');
      const buf = Buffer.alloc(payload.length);
      fs.readSync(fd, buf, 0, buf.length, 0);
      fs.closeSync(fd);
      if (!buf.equals(payload)) throw new Error('archive content changed while in use');
      await sleep(holdMs / slices);
    }
    lease.discard([target]);
  } catch (error) {
    failure = (error as Error).message;
  } finally {
    lease.release();
  }
  process.stdout.write(JSON.stringify({ ok: failure === null, failure }));
}

async function sweep(appsRoot: string, iterations: number): Promise<void> {
  let removedFiles = 0;
  for (let i = 0; i < iterations; i += 1) {
    removedFiles += sweepArchives({ minAgeMs: 0, appsRoots: [appsRoot], downloadDirs: [], registryRoot: path.join(appsRoot, '..', 'no-registry') }).removedFiles;
    await sleep(5);
  }
  process.stdout.write(JSON.stringify({ ok: true, removedFiles }));
}

if (mode === 'install') await install(args[0]!, args[1]!, args[2]!, Number(args[3]));
else if (mode === 'sweep') await sweep(args[0]!, Number(args[1]));
else process.exit(2);
