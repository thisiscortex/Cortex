#!/usr/bin/env node
// READ-ONLY audit of duplicated native libs / model weights / executables
// across Cortex-managed app roots. Never modifies, moves or deletes anything,
// never follows symlinks. Dependency-free (node >= 18).
//
// Usage: node scripts/audit-shared-libs.mjs [--json] [--min-bytes N] [--no-codesign]
//          [--root label=path[:depth] ...]   (replaces the default roots)
// Env:   CORTEX_SESSIONS_DIR, CORTEX_APPSUPPORT_DIR, HF_HUB_CACHE
//
// Note: APFS clones (cp -c / clonefile) share blocks but have DIFFERENT inodes
// and nlink 1, so they are NOT detectable from stat(). Copies reported as
// separate inodes may already be clones. Only hardlinks (same dev:ino) are
// detected here, so "bytes wasted" is an upper bound. `bytesSaved` is the sum
// over inodes of (paths - 1) * size, i.e. what hardlinks (e.g. lib/shared-libs) already save.
// The shared-libs store itself is not a root, so its canonical file is not counted as a path.

import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import crypto from 'node:crypto'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'

const EXT = new Set(['.dylib', '.so', '.node', '.safetensors', '.bin', '.gguf', '.pt'])
const MB = 1024 * 1024
const MACHO_MAGIC = [0xfeedface, 0xfeedfacf, 0xcefaedfe, 0xcffaedfe, 0xcafebabe, 0xbebafeca]

export function defaultRoots(env = process.env) {
  const sessions = env.CORTEX_SESSIONS_DIR || path.join(os.homedir(), '.cortex-ai-sessions-w3i')
  const appSupport = env.CORTEX_APPSUPPORT_DIR || path.join(os.homedir(), 'Library', 'Application Support', 'W3I')
  const hf = env.HF_HUB_CACHE || path.join(os.homedir(), '.cache', 'huggingface', 'hub')
  return [
    { label: 'apps', path: path.join(sessions, 'apps'), depth: 1 },
    { label: 'appstore', path: path.join(sessions, 'appstore'), depth: 1 },
    { label: 'voice-tts', path: path.join(sessions, 'voice-tts'), depth: 0 },
    { label: 'runtimes', path: path.join(sessions, 'runtimes'), depth: 1 },
    { label: 'scripts', path: path.join(sessions, 'scripts'), depth: 1 },
    { label: 'voice-stt', path: path.join(appSupport, 'voice-stt'), depth: 0 },
    { label: 'hf-hub', path: hf, depth: 1, allFiles: true },
  ]
}

function parseArgs(argv) {
  const o = { json: false, minBytes: MB, codesign: true, roots: null }
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]
    if (a === '--json') o.json = true
    else if (a === '--no-codesign') o.codesign = false
    else if (a === '--min-bytes') o.minBytes = Number(argv[++i])
    else if (a === '--root') {
      const m = /^([^=]+)=(.+?)(?::(\d+))?$/.exec(argv[++i] || '')
      if (!m) throw new Error('--root expects label=path[:depth]')
      ;(o.roots ||= []).push({ label: m[1], path: m[2], depth: m[3] ? Number(m[3]) : 1 })
    } else throw new Error(`unknown arg ${a}`)
  }
  return o
}

function isMachO(file) {
  let fd
  try {
    fd = fs.openSync(file, 'r')
    const b = Buffer.alloc(4)
    if (fs.readSync(fd, b, 0, 4, 0) < 4) return false
    return MACHO_MAGIC.includes(b.readUInt32BE(0))
  } catch {
    return false
  } finally {
    if (fd !== undefined) try { fs.closeSync(fd) } catch {}
  }
}

function sha256(file) {
  const h = crypto.createHash('sha256')
  const fd = fs.openSync(file, 'r')
  const buf = Buffer.allocUnsafe(MB)
  try {
    let n
    while ((n = fs.readSync(fd, buf, 0, buf.length, null)) > 0) h.update(buf.subarray(0, n))
  } finally {
    fs.closeSync(fd)
  }
  return h.digest('hex')
}

function parseDistInfo(name) {
  const m = /^(.+?)-([^-]+)\.dist-info$/.exec(name)
  return m ? { pkg: m[1].toLowerCase().replace(/[-_.]+/g, '-'), version: m[2] } : null
}

function codesignStatus(file) {
  // `codesign -dv` writes to stderr; exit 1 when unsigned.
  const r = spawnSync('codesign', ['-dv', '--verbose=2', file], { encoding: 'utf8', timeout: 20000 })
  if (r.error) return { status: 'unknown', detail: String(r.error.message) }
  const out = (r.stderr || '') + (r.stdout || '')
  if (/not signed at all/i.test(out)) return { status: 'unsigned' }
  const team = /TeamIdentifier=(\S+)/.exec(out)?.[1]
  const flags = /flags=\S+\(([^)]*)\)/.exec(out)?.[1] || ''
  if (/Signature=adhoc/.test(out) || /adhoc/.test(flags)) return { status: 'ad-hoc' }
  if (team && team !== 'not') {
    return { status: /Authority=Developer ID Application/.test(out) ? 'developer-id' : 'signed-other', teamId: team }
  }
  if (r.status !== 0) return { status: 'unknown', detail: out.slice(0, 120) }
  return { status: 'signed-no-team' }
}

export function walkRoots(roots, minBytes) {
  const candidates = []
  const packages = []
  const stats = { files: 0, dirs: 0, symlinksSkipped: 0, symlinkEscapes: [], unreadable: 0, rootsMissing: [], rootsScanned: [] }
  const seen = new Set()
  for (const root of roots) {
    let real
    try { real = fs.realpathSync(root.path) } catch { stats.rootsMissing.push(root.label); continue }
    stats.rootsScanned.push(root.label)
    const stack = [real]
    while (stack.length) {
      const dir = stack.pop()
      let ents
      try { ents = fs.readdirSync(dir, { withFileTypes: true }) } catch { stats.unreadable++; continue }
      stats.dirs++
      for (const e of ents) {
        const full = path.join(dir, e.name)
        let st
        try { st = fs.lstatSync(full) } catch { stats.unreadable++; continue }
        if (st.isSymbolicLink()) {
          stats.symlinksSkipped++
          try {
            const target = path.resolve(dir, fs.readlinkSync(full))
            if (target !== real && !target.startsWith(real + path.sep)) stats.symlinkEscapes.push(full)
          } catch {}
          continue
        }
        const rel = path.relative(real, full).split(path.sep)
        const owner = root.depth > 0 && rel.length > root.depth ? `${root.label}/${rel[0]}` : root.label
        if (st.isDirectory()) {
          if (e.name.endsWith('.dist-info') && path.basename(dir) === 'site-packages') {
            const p = parseDistInfo(e.name)
            if (p) packages.push({ ...p, owner, site: dir })
          }
          stack.push(full)
          continue
        }
        if (!st.isFile()) continue
        stats.files++
        if (st.size < minBytes || seen.has(full)) continue
        const ext = path.extname(e.name).toLowerCase()
        if (!(EXT.has(ext) || (st.mode & 0o111) !== 0 || root.allFiles)) continue
        seen.add(full)
        candidates.push({ file: full, size: st.size, ino: `${st.dev}:${st.ino}`, nlink: st.nlink, owner })
      }
    }
  }
  return { candidates, packages, stats }
}

export function analyze({ roots, minBytes = MB, codesign = true }) {
  const { candidates, packages, stats } = walkRoots(roots, minBytes)
  const bySize = new Map()
  for (const c of candidates) {
    if (!bySize.has(c.size)) bySize.set(c.size, [])
    bySize.get(c.size).push(c)
  }
  const dupes = []
  let hashed = 0
  for (const group of bySize.values()) {
    if (group.length < 2) continue
    const hashByIno = new Map()
    const sub = new Map()
    for (const c of group) {
      let h = hashByIno.get(c.ino)
      if (!h) {
        try { h = sha256(c.file); hashed++ } catch { stats.unreadable++; continue }
        hashByIno.set(c.ino, h)
      }
      if (!sub.has(h)) sub.set(h, [])
      sub.get(h).push(c)
    }
    for (const [h, files] of sub) if (files.length > 1) dupes.push({ h, files })
  }
  const groups = []
  for (const { h, files } of dupes) {
    const size = files[0].size
    const uniqueInodes = new Set(files.map((f) => f.ino)).size
    // Bytes already saved by hardlinks: every extra path to an inode costs nothing.
    const pathsPerInode = new Map()
    for (const f of files) pathsPerInode.set(f.ino, (pathsPerInode.get(f.ino) || 0) + 1)
    const bytesSaved = [...pathsPerInode.values()].reduce((n, k) => n + (k - 1) * size, 0)
    const machO = isMachO(files[0].file)
    let signature = { status: 'not-macho' }
    if (machO) signature = codesign && uniqueInodes > 1 ? codesignStatus(files[0].file) : { status: 'not-checked' }
    const inSitePackages = files.some((f) => f.file.includes(`${path.sep}site-packages${path.sep}`))
    let cls
    if (uniqueInodes === 1) cls = 'already deduplicated (hardlinked)'
    else if (machO && ['developer-id', 'signed-other'].includes(signature.status)) cls = 'leave alone (signed third-party)'
    else if (inSitePackages) cls = 'shareable via venv/uv hardlink layer'
    else cls = 'safe to dedupe by clone'
    groups.push({
      sha256: h,
      size,
      copies: files.length,
      uniqueInodes,
      hardlinkedCopies: files.length - uniqueInodes,
      bytesWasted: (uniqueInodes - 1) * size,
      bytesSaved,
      machO,
      signature,
      classification: cls,
      owners: [...new Set(files.map((f) => f.owner))].sort(),
      files: files.map((f) => ({ path: f.file, owner: f.owner, nlink: f.nlink, inode: f.ino })),
    })
  }
  groups.sort((a, b) => b.bytesWasted - a.bytesWasted)

  const pk = new Map()
  for (const p of packages) {
    if (!pk.has(p.pkg)) pk.set(p.pkg, new Map())
    const vs = pk.get(p.pkg)
    if (!vs.has(p.version)) vs.set(p.version, new Set())
    vs.get(p.version).add(`${p.owner} (${p.site})`)
  }
  const packageSkew = [...pk]
    .map(([pkg, vs]) => ({
      pkg,
      installs: [...vs.values()].reduce((n, s) => n + s.size, 0),
      versionCount: vs.size,
      versions: Object.fromEntries([...vs].map(([v, s]) => [v, [...s].sort()])),
    }))
    .filter((e) => e.installs > 1)
    .sort((a, b) => b.versionCount - a.versionCount || b.installs - a.installs || a.pkg.localeCompare(b.pkg))

  return {
    generatedAt: new Date().toISOString(),
    roots,
    stats,
    totals: {
      candidateFiles: candidates.length,
      candidateBytes: candidates.reduce((n, c) => n + c.size, 0),
      filesHashed: hashed,
      duplicateGroups: groups.length,
      bytesWasted: groups.reduce((n, g) => n + g.bytesWasted, 0),
      bytesSaved: groups.reduce((n, g) => n + g.bytesSaved, 0),
      bytesWastedByClass: groups.reduce((m, g) => ((m[g.classification] = (m[g.classification] || 0) + g.bytesWasted), m), {}),
    },
    groups,
    packageSkew,
    apfsCloneNote: 'APFS clones have distinct inodes and are not detectable via stat(); wasted bytes are an upper bound if copies are already clones.',
  }
}

const fmt = (n) => (n >= 1 << 30 ? (n / (1 << 30)).toFixed(2) + ' GB' : (n / MB).toFixed(1) + ' MB')

function printHuman(r) {
  const L = console.log
  L(`Roots scanned: ${r.stats.rootsScanned.join(', ') || '(none)'}`)
  if (r.stats.rootsMissing.length) L(`Roots NOT present: ${r.stats.rootsMissing.join(', ')}`)
  L(`Files seen: ${r.stats.files}; candidates: ${r.totals.candidateFiles} (${fmt(r.totals.candidateBytes)}); hashed: ${r.totals.filesHashed}; symlinks skipped: ${r.stats.symlinksSkipped} (escaping root: ${r.stats.symlinkEscapes.length}); unreadable: ${r.stats.unreadable}`)
  L(`Duplicate groups: ${r.totals.duplicateGroups}; bytes wasted: ${fmt(r.totals.bytesWasted)}; bytes already saved by hardlinks: ${fmt(r.totals.bytesSaved)} (${r.totals.bytesSaved} B)`)
  for (const [k, v] of Object.entries(r.totals.bytesWastedByClass)) L(`  ${k}: ${fmt(v)}`)
  L('\nWASTED     SAVED      SIZE      COPIES/INODES  SIGNATURE        CLASS                                 OWNERS')
  for (const g of r.groups) {
    const sig = g.signature.status + (g.signature.teamId ? `:${g.signature.teamId}` : '')
    L(`${fmt(g.bytesWasted).padEnd(10)} ${fmt(g.bytesSaved).padEnd(10)} ${fmt(g.size).padEnd(9)} ${`${g.copies}/${g.uniqueInodes}`.padEnd(14)} ${sig.padEnd(16)} ${g.classification.padEnd(37)} ${g.owners.join(', ')}`)
    L(`                      ${path.basename(g.files[0].path)}  sha256=${g.sha256.slice(0, 12)}`)
  }
  L('\nPython package skew (packages installed in >1 site-packages; key ML packages or >1 version):')
  const hot = new Set(['torch', 'numpy', 'mlx', 'mlx-lm', 'mlx-whisper', 'llvmlite', 'numba', 'scipy', 'torchaudio'])
  for (const p of r.packageSkew.filter((p) => hot.has(p.pkg) || p.versionCount > 1).slice(0, 40)) {
    L(`  ${p.pkg}: ${p.installs} installs, ${p.versionCount} version(s)`)
    for (const [v, owners] of Object.entries(p.versions)) L(`    ${v}: ${[...new Set(owners.map((o) => o.split(' ')[0]))].join(', ')}`)
  }
  L('\nAPFS note: ' + r.apfsCloneNote)
}

if (process.argv[1] && fs.realpathSync(process.argv[1]) === fs.realpathSync(fileURLToPath(import.meta.url))) {
  const args = parseArgs(process.argv.slice(2))
  const result = analyze({ roots: args.roots || defaultRoots(), minBytes: args.minBytes, codesign: args.codesign })
  if (args.json) console.log(JSON.stringify(result, null, 2))
  else printHuman(result)
}
