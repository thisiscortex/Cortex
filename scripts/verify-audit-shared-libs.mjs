// Verifier for scripts/audit-shared-libs.mjs using a temp fixture tree.
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { analyze } from './audit-shared-libs.mjs'

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'audit-fixture-'))
const outside = fs.mkdtempSync(path.join(os.tmpdir(), 'audit-outside-'))
try {
  const root = path.join(tmp, 'root')
  const w = (rel, buf) => {
    const p = path.join(root, rel)
    fs.mkdirSync(path.dirname(p), { recursive: true })
    fs.writeFileSync(p, buf)
    return p
  }
  const A = Buffer.alloc(4096, 1)
  const B = Buffer.alloc(4096, 2) // same size, different content
  w('appA/lib/x.dylib', A)
  w('appB/lib/x.dylib', A) // plain duplicate
  w('appC/venv/lib/python3.12/site-packages/torch/libt.so', B)
  w('appD/venv/lib/python3.12/site-packages/torch/libt.so', B)
  fs.mkdirSync(path.join(root, 'appC/venv/lib/python3.12/site-packages/torch-2.2.2.dist-info'))
  fs.mkdirSync(path.join(root, 'appD/venv/lib/python3.12/site-packages/torch-2.5.0.dist-info'))
  const h1 = w('appE/h1.safetensors', Buffer.alloc(8192, 3))
  fs.mkdirSync(path.join(root, 'appF'))
  fs.linkSync(h1, path.join(root, 'appF/h2.safetensors')) // hardlink pair
  w('appG/small.dylib', Buffer.alloc(10, 9)) // below threshold
  w('appG/small2.dylib', Buffer.alloc(10, 9))
  // symlink escape: points outside root at a file that duplicates A
  fs.writeFileSync(path.join(outside, 'x.dylib'), A)
  fs.symlinkSync(outside, path.join(root, 'appG/escape'))
  fs.symlinkSync(path.join(outside, 'x.dylib'), path.join(root, 'appG/escape.dylib'))

  const before = snapshot(root)
  const r = analyze({ roots: [{ label: 't', path: root, depth: 1 }], minBytes: 1024, codesign: false })

  const byOwners = (o) => r.groups.find((g) => g.owners.join() === o)
  const dup = byOwners('t/appA,t/appB')
  assert.ok(dup, 'plain duplicate found')
  assert.equal(dup.bytesWasted, 4096)
  assert.equal(dup.classification, 'safe to dedupe by clone')
  assert.equal(dup.copies, 2)

  const venv = byOwners('t/appC,t/appD')
  assert.ok(venv, 'site-packages duplicate found')
  assert.equal(venv.classification, 'shareable via venv/uv hardlink layer')

  const hl = byOwners('t/appE,t/appF')
  assert.ok(hl, 'hardlink group found')
  assert.equal(hl.bytesWasted, 0)
  assert.equal(hl.uniqueInodes, 1)
  assert.equal(hl.hardlinkedCopies, 1)
  assert.match(hl.classification, /already deduplicated/)
  assert.ok(hl.files.every((f) => f.nlink === 2))
  assert.equal(hl.bytesSaved, 8192, 'hardlinked pair saves one copy')
  assert.equal(dup.bytesSaved, 0, 'separate inodes save nothing')
  assert.equal(r.totals.bytesSaved, 8192)

  assert.equal(r.groups.length, 3, 'below-threshold files and symlink targets excluded')
  assert.equal(r.totals.bytesWasted, 4096 + 4096)
  assert.ok(r.groups.every((g) => g.files.every((f) => !f.path.includes('escape'))), 'symlinks not followed')
  assert.equal(r.stats.symlinksSkipped, 2)
  assert.equal(r.stats.symlinkEscapes.length, 2)
  const torch = r.packageSkew.find((p) => p.pkg === 'torch')
  assert.ok(torch && torch.versionCount === 2, 'torch version skew reported')
  assert.equal(r.groups[0].bytesWasted >= r.groups[1].bytesWasted, true)
  assert.deepEqual(snapshot(root), before, 'tree unchanged (read-only)')
  assert.deepEqual(fs.readdirSync(outside), ['x.dylib'])
  console.log('verify-audit-shared-libs: OK')
} finally {
  fs.rmSync(tmp, { recursive: true, force: true })
  fs.rmSync(outside, { recursive: true, force: true })
}

function snapshot(dir) {
  const out = []
  const walk = (d) => {
    for (const e of fs.readdirSync(d, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
      const p = path.join(d, e.name)
      const st = fs.lstatSync(p)
      out.push(`${p}|${st.ino}|${st.size}|${st.mtimeMs}|${st.nlink}`)
      if (e.isDirectory()) walk(p)
    }
  }
  walk(dir)
  return out
}
