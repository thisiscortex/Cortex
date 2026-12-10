/**
 * huggingface_hub's shared-blob layout: the big files live once in
 * `<hub>/blobs/<shard>/<sha>` and each repo's `blobs/<sha>` is a symlink to
 * them. The scan must count them and delete must free them without breaking a
 * second repo that links the same content.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const hub = fs.mkdtempSync(path.join(os.tmpdir(), 'cortex-hf-shared-'));
process.env.HF_HUB_CACHE = hub;
process.env.CORTEX_MODELS_LEDGER = path.join(hub, 'ledger.json');

function sharedBlob(sha: string, bytes: number): string {
  const file = path.join(hub, 'blobs', sha.slice(0, 2), sha);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, Buffer.alloc(bytes, 1));
  fs.writeFileSync(path.join(hub, 'blobs', '.huggingface-shared-blobs'), '1');
  fs.writeFileSync(`${file}.refs`, 'x');
  fs.writeFileSync(`${file}.lock`, '');
  return file;
}

function repo(dirName: string, links: Record<string, string>, ownBytes = 10): void {
  const dir = path.join(hub, dirName);
  fs.mkdirSync(path.join(dir, 'blobs'), { recursive: true });
  fs.mkdirSync(path.join(dir, 'snapshots', 'rev'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'blobs', 'small'), Buffer.alloc(ownBytes, 1));
  fs.symlinkSync(path.join('..', '..', 'blobs', 'small'), path.join(dir, 'snapshots', 'rev', 'config.json'));
  for (const [sha, target] of Object.entries(links)) {
    fs.symlinkSync(target, path.join(dir, 'blobs', sha));
    fs.symlinkSync(path.join('..', '..', 'blobs', sha), path.join(dir, 'snapshots', 'rev', `${sha}.bin`));
  }
}

async function main() {
  const big = sharedBlob('ab' + '0'.repeat(62), 5000);
  const other = sharedBlob('cd' + '1'.repeat(62), 700);
  repo('models--org--solo', { ['ab' + '0'.repeat(62)]: big, ['cd' + '1'.repeat(62)]: other });
  repo('models--org--twin', { ['ab' + '0'.repeat(62)]: big });

  const { buildModelInventory } = await import('../lib/models/inventory');
  const { deleteModel } = await import('../lib/models/delete');

  const inv = await buildModelInventory();
  const size = (key: string) => inv.models.find((m) => m.key === key)?.totalBytes;
  const total = (size('hf:org/solo') ?? 0) + (size('hf:org/twin') ?? 0);
  assert.equal(total, 5000 + 700 + 20, 'a shared blob is counted once across repos, plus each repo\'s own files');
  assert.ok((size('hf:org/solo') ?? 0) >= 5000, 'the repo that reaches a shared blob first owns it');
  assert.equal(inv.stores.find((s) => s.store === 'hf')?.totalBytes, total);

  const first = await deleteModel('hf:org/solo', { force: true });
  assert.ok(fs.existsSync(big), 'a blob another repo still links must stay');
  assert.ok(!fs.existsSync(other), 'a blob no repo links must be removed');
  assert.ok(!fs.existsSync(`${other}.refs`) && !fs.existsSync(`${other}.lock`), 'its sidecar files go too');
  assert.ok(!fs.existsSync(path.dirname(other)), 'the empty shard folder is removed');
  assert.equal(first.freedBytes, 10 + 700);
  assert.ok(fs.readlinkSync(path.join(hub, 'models--org--twin', 'blobs', 'ab' + '0'.repeat(62))), 'the twin still resolves');
  assert.equal(fs.statSync(path.join(hub, 'models--org--twin', 'snapshots', 'rev', 'ab' + '0'.repeat(62) + '.bin')).size, 5000);

  const second = await deleteModel('hf:org/twin', { force: true });
  assert.ok(!fs.existsSync(big), 'the last repo takes the shared blob with it');
  assert.equal(second.freedBytes, 10 + 5000);

  fs.rmSync(hub, { recursive: true, force: true });
  console.log('verify-models-shared-blobs: all checks passed');
}

main().catch((error) => { console.error(error); process.exitCode = 1; });
