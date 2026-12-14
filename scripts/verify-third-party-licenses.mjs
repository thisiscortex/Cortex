#!/usr/bin/env node
/**
 * Third-party license guard. Every upstream source that Cortex or an App Store
 * app copies, adapts or pins must keep its author's license.
 *
 * One run, two phases:
 *   1. Cortex source  — `third_party/LICENSES.json` registers each vendored
 *      upstream; its license file must exist, be byte-identical (sha256), and
 *      still name the author. Any LICENSE/NOTICE/UPSTREAM file outside a
 *      registered path, and any manifest pin of an unregistered repo, fails.
 *   2. Store listings — fetch thisiscortex `/api/listings`, map every app to its
 *      package repo through the signed registry, and inspect each repo's latest
 *      release through the GitHub API (no clone): vendored dirs must carry a
 *      license, git-pin/npm-pin upstreams must have a detectable license, and
 *      every license file's blob sha is locked in
 *      `third_party/APP_LICENSES.lock.json` so a deletion or edit is an alert.
 *
 * Usage:
 *   node scripts/verify-third-party-licenses.mjs                # both phases
 *   node scripts/verify-third-party-licenses.mjs --source-only  # offline
 *   node scripts/verify-third-party-licenses.mjs --listings-only
 *   node scripts/verify-third-party-licenses.mjs --app <id>     # one listing
 *   node scripts/verify-third-party-licenses.mjs --update-lock  # after reviewing a legitimate change
 *   node scripts/verify-third-party-licenses.mjs --live         # also compare source SPDX ids with GitHub
 *
 * Phase 2 reads private repos: it needs GITHUB_TOKEN/GH_TOKEN or `gh auth login`
 * with read access to the thisiscortex org. Exit 1 on any failure.
 */
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const registry = JSON.parse(fs.readFileSync(path.join(root, 'third_party/LICENSES.json'), 'utf8'));
const lockPath = path.join(root, 'third_party/APP_LICENSES.lock.json');
const args = process.argv.slice(2);
const flag = (name) => args.includes(name);
const flagValue = (name) => (args.includes(name) ? args[args.indexOf(name) + 1] : undefined);
const LISTINGS_URL = process.env.CORTEX_LISTINGS_URL || 'https://www.thisiscortex.com/api/listings';
const REGISTRY_URL = process.env.CORTEX_REGISTRY_URL || 'https://www.thisiscortex.com/api/appstore/registry/v1';

const failures = [];
const warnings = [];
const fail = (msg) => failures.push(msg);
const warn = (msg) => warnings.push(msg);

const NOTICE_BASENAME = /^(LICEN[CS]E|COPYING|NOTICE|UPSTREAM|THIRD[_-]PARTY)([._-].*)?$/i;
const CODE_EXT = /\.(tsx?|jsx?|mjs|cjs|json|css|py|ya?ml)$/i;
/** A real notice file; `upstream-lock.json`, `license-key-form.tsx` and friends are not. */
const isNoticeFile = (file) => {
  const base = file.split('/').pop();
  return NOTICE_BASENAME.test(base) && !CODE_EXT.test(base) && !/(^|\/)node_modules\//.test(file);
};
const isLicenseFile = (file) => /^(LICEN[CS]E|COPYING)/i.test(file.split('/').pop());
const normRepo = (repo) => repo.trim().replace(/^https:\/\/github\.com\//i, '').replace(/\.git$/i, '').replace(/\/$/, '').toLowerCase();
const sha256 = (file) => createHash('sha256').update(fs.readFileSync(file)).digest('hex');
const under = (file, dir) => file === dir || file.startsWith(`${dir}/`);
const COPYLEFT = /^(A?GPL|LGPL|MPL|EUPL|SSPL|CC-BY-(NC|SA)|NOASSERTION|NONE)/i;

// ───────────────────────── Phase 1: Cortex source ─────────────────────────

function checkVendored() {
  for (const entry of registry.vendored) {
    if (!fs.existsSync(path.join(root, entry.path))) {
      fail(`[${entry.id}] vendored path "${entry.path}" no longer exists — remove its registry entry only if the upstream code is really gone.`);
      continue;
    }
    if (!entry.licenseFiles?.length) {
      fail(`[${entry.id}] has no licenseFiles; a vendored source must carry upstream's license.`);
      continue;
    }
    let holderSeen = false;
    for (const lf of entry.licenseFiles) {
      const abs = path.join(root, lf.path);
      if (!fs.existsSync(abs) || fs.statSync(abs).size === 0) {
        fail(`[${entry.id}] license file "${lf.path}" is missing or empty — upstream (${entry.upstream}) license must not be removed.`);
        continue;
      }
      if (lf.sha256 && sha256(abs) !== lf.sha256) {
        fail(`[${entry.id}] "${lf.path}" differs from the registered upstream license (sha256 drift). Restore it, or if upstream changed its license, update third_party/LICENSES.json deliberately.`);
      } else if (!lf.sha256) {
        warn(`[${entry.id}] "${lf.path}" has no pinned sha256; edits to it will not be detected.`);
      }
      if (fs.readFileSync(abs, 'utf8').toLowerCase().includes(entry.holder.toLowerCase())) holderSeen = true;
    }
    if (!holderSeen) fail(`[${entry.id}] no license file names the copyright holder "${entry.holder}" — the author's notice was removed or replaced.`);
  }
}

function checkUndeclaredAndManifests() {
  const tracked = execFileSync('git', ['ls-files'], { cwd: root, maxBuffer: 1 << 28 }).toString().split('\n').filter(Boolean);
  const declared = [...registry.vendored, ...registry.firstParty].map((e) => e.path);
  const ownRootFiles = new Set(['LICENSE.md', 'THIRD_PARTY_LICENSES.md']);
  for (const file of tracked) {
    if (!isNoticeFile(file) || !fs.existsSync(path.join(root, file))) continue;
    if (file.startsWith('fixtures/') || ownRootFiles.has(file) || declared.some((dir) => under(file, dir))) continue;
    fail(`Undeclared license/upstream file "${file}": register the upstream in third_party/LICENSES.json (vendored) or firstParty.`);
  }
  const allowed = new Set(registry.pinnedSources.map((s) => normRepo(s.repo)));
  for (const rel of tracked.filter((f) => /cortex-app\.json$/.test(f) && !f.startsWith('fixtures/'))) {
    const sources = JSON.parse(fs.readFileSync(path.join(root, rel), 'utf8'))?.install?.sources ?? [];
    for (const source of sources) {
      if (source.repo && !allowed.has(normRepo(source.repo))) {
        fail(`${rel} pins ${source.repo}, which is not in third_party/LICENSES.json pinnedSources — record its license first.`);
      }
    }
  }
}

// ───────────────────────── GitHub / HTTP helpers ─────────────────────────

let tokenCache;
function githubToken() {
  if (tokenCache !== undefined) return tokenCache;
  tokenCache = process.env.GITHUB_TOKEN || process.env.GH_TOKEN || '';
  if (!tokenCache) {
    try { tokenCache = execFileSync('gh', ['auth', 'token'], { stdio: ['ignore', 'pipe', 'ignore'] }).toString().trim(); } catch { tokenCache = ''; }
  }
  return tokenCache;
}

async function github(apiPath, { raw = false } = {}) {
  const headers = { 'User-Agent': 'cortex-license-check', Accept: raw ? 'application/vnd.github.raw+json' : 'application/vnd.github+json' };
  if (githubToken()) headers.Authorization = `Bearer ${githubToken()}`;
  const res = await fetch(`https://api.github.com/${apiPath}`, { headers });
  if (res.status === 404) return null;
  if (!res.ok) throw new Error(`GitHub ${res.status} for ${apiPath}`);
  return raw ? res.text() : res.json();
}

async function getJson(url) {
  const res = await fetch(url, { headers: { 'User-Agent': 'cortex-license-check' } });
  if (!res.ok) throw new Error(`${url} answered ${res.status}`);
  return res.json();
}

// ─────────────────────── Phase 2: one app repository ───────────────────────

/** Resolve the tree of what actually ships: the latest release tag, else the default branch. */
async function loadAppTree(repo) {
  const release = await github(`repos/${repo}/releases/latest`).catch(() => null);
  const ref = release?.tag_name || 'HEAD';
  const tree = await github(`repos/${repo}/git/trees/${encodeURIComponent(ref)}?recursive=1`);
  if (!tree) throw new Error(`cannot read ${repo}@${ref} — token lacks access?`);
  return { ref, truncated: !!tree.truncated, blobs: tree.tree.filter((e) => e.type === 'blob') };
}

/** Directories that hold copied upstream code, each of which must carry a license. */
function vendoredRoots(paths) {
  const roots = new Set();
  for (const p of paths) {
    const segs = p.split('/');
    for (let i = 0; i < segs.length - 1; i++) {
      const seg = segs[i].toLowerCase();
      if (seg === 'vendor' || seg === 'third_party' || seg === 'third-party') {
        // vendor/<name>/… : each child is a separate upstream copy.
        if (segs.length > i + 2) roots.add(segs.slice(0, i + 2).join('/'));
        break;
      }
      if (seg === 'upstream' || seg.endsWith('-upstream')) { roots.add(segs.slice(0, i + 1).join('/')); break; }
    }
  }
  return [...roots];
}

async function inspectApp(id, repo, appLock, nextLock) {
  const tag = `[${id}]`;
  const { ref, truncated, blobs } = await loadAppTree(repo);
  if (truncated) warn(`${tag} ${repo}@${ref} tree is truncated by GitHub; some files were not inspected.`);
  const paths = blobs.map((b) => b.path);
  const noticeFiles = blobs.filter((b) => isNoticeFile(b.path));
  const record = { repo, ref, licenseFiles: Object.fromEntries(noticeFiles.map((b) => [b.path, b.sha])), sources: {} };
  nextLock[id] = record;

  const manifestText = paths.includes('cortex-app.json') ? await github(`repos/${repo}/contents/cortex-app.json?ref=${encodeURIComponent(ref)}`, { raw: true }) : null;
  let manifest = {};
  try { manifest = manifestText ? JSON.parse(manifestText) : {}; } catch { warn(`${tag} cortex-app.json is not valid JSON.`); }
  const install = manifest.install ?? {};

  // Copied upstream directories must carry their license.
  const roots = vendoredRoots(paths);
  for (const dir of roots) {
    if (!noticeFiles.some((b) => isLicenseFile(b.path) ? under(b.path, dir) : false) && !noticeFiles.some((b) => under(b.path, dir))) {
      fail(`${tag} ${repo}: vendored "${dir}" carries no LICENSE/NOTICE — the upstream author's license was dropped.`);
    }
  }
  const rootNotices = noticeFiles.filter((b) => !b.path.includes('/'));
  if (!rootNotices.length) {
    // Only a repo with no notice file anywhere is a failure; nested layouts (addons/<id>/LICENSE) are fine.
    (noticeFiles.length ? warn : fail)(`${tag} ${repo}: no root LICENSE/NOTICE/THIRD_PARTY_NOTICES.`);
  }

  // Pinned git upstreams: license must be detectable at the pin, and credited in the notices.
  const noticeText = (await Promise.all(rootNotices.filter((b) => /THIRD|UPSTREAM|NOTICE/i.test(b.path))
    .map((b) => github(`repos/${repo}/contents/${b.path}?ref=${encodeURIComponent(ref)}`, { raw: true }).catch(() => '')))).join('\n').toLowerCase();
  for (const source of install.sources ?? []) {
    const up = normRepo(source.repo ?? '');
    if (!up) continue;
    const lic = await github(`repos/${up}/license?ref=${source.commit}`).catch(() => null);
    const spdx = lic?.license?.spdx_id ?? 'NONE';
    record.sources[up] = { spdx, licenseSha: lic?.sha ?? null };
    const waiver = (registry.pinWaivers ?? []).find((w) => normRepo(w.repo) === up && w.commit === source.commit);
    if (!lic && waiver) warn(`${tag} upstream ${up}@${String(source.commit).slice(0, 8)} has no license file; waived: ${waiver.reason}`);
    else if (!lic) fail(`${tag} upstream ${up}@${String(source.commit).slice(0, 8)} has no license file — you may not redistribute or run it unlicensed.`);
    else if (COPYLEFT.test(spdx)) warn(`${tag} upstream ${up} is ${spdx}; confirm the obligations are met.`);
    if (!noticeText.includes(up.split('/')[1]) && !noticeText.includes(up)) warn(`${tag} notices do not credit upstream ${up}.`);
  }
  if (install.npm?.package) {
    const key = `npm:${install.npm.package}`;
    const meta = await getJson(`https://registry.npmjs.org/${install.npm.package.replace('/', '%2f')}/${install.npm.version}`).catch(() => null);
    const spdx = (typeof meta?.license === 'string' ? meta.license : meta?.license?.type) || 'NONE';
    record.sources[key] = { spdx, licenseSha: null };
    if (!meta) warn(`${tag} could not read npm metadata for ${install.npm.package}@${install.npm.version}.`);
    else if (spdx === 'NONE') fail(`${tag} npm package ${install.npm.package} declares no license.`);
    else if (COPYLEFT.test(spdx)) warn(`${tag} npm package ${install.npm.package} is ${spdx}; confirm the obligations are met.`);
  }

  // Compare against what was reviewed last time.
  if (!appLock) { fail(`${tag} is not in third_party/APP_LICENSES.lock.json — review it, then run --update-lock.`); return; }
  for (const [file, sha] of Object.entries(appLock.licenseFiles ?? {})) {
    if (!(file in record.licenseFiles)) fail(`${tag} ${repo}: license/notice file "${file}" was REMOVED since the last review.`);
    else if (record.licenseFiles[file] !== sha) fail(`${tag} ${repo}: license/notice file "${file}" was MODIFIED since the last review.`);
  }
  for (const [src, was] of Object.entries(appLock.sources ?? {})) {
    const now = record.sources[src];
    if (!now) warn(`${tag} source ${src} is no longer used.`);
    else if (now.spdx !== was.spdx) fail(`${tag} upstream ${src} license changed ${was.spdx} → ${now.spdx}.`);
    else if (was.licenseSha && now.licenseSha !== was.licenseSha) fail(`${tag} upstream ${src} license text changed at the new pin.`);
  }
  for (const src of Object.keys(record.sources)) if (!(src in (appLock.sources ?? {}))) fail(`${tag} new upstream ${src} was not reviewed — run --update-lock after checking its license.`);
}

async function checkListings() {
  const only = flagValue('--app');
  const [{ listings }, reg] = await Promise.all([getJson(LISTINGS_URL), getJson(REGISTRY_URL)]);
  const lock = fs.existsSync(lockPath) ? JSON.parse(fs.readFileSync(lockPath, 'utf8')) : { apps: {} };
  const nextLock = {};
  if (!githubToken()) warn('No GitHub token (GITHUB_TOKEN or `gh auth login`): private app repos cannot be inspected.');
  let inspected = 0;
  // Walk the union: every listed app AND every signed-registry package, even one with no listing yet.
  const byId = new Map(reg.packages.map((p) => [p.id, p]));
  const listed = new Map(listings.map((l) => [l.id, l]));
  for (const id of new Set([...listed.keys(), ...byId.keys()])) {
    if (only && id !== only) continue;
    const pkg = byId.get(id);
    if (!pkg) { warn(`[${id}] listed (${listed.get(id).status}) but has no registry package; bundled in Cortex source or not yet published — NOT inspected.`); continue; }
    if (!listed.has(id)) warn(`[${id}] is in the signed registry but has no store listing; inspected anyway.`);
    try {
      await inspectApp(id, normRepo(pkg.repository), lock.apps?.[id], nextLock);
      inspected += 1;
    } catch (error) {
      fail(`[${id}] could not be inspected: ${error.message}`);
    }
  }
  if (flag('--update-lock') && !only) {
    fs.writeFileSync(lockPath, `${JSON.stringify({ schemaVersion: 1, apps: nextLock }, null, 2)}\n`);
    console.log(`Wrote ${path.relative(root, lockPath)} (${Object.keys(nextLock).length} apps).`);
  }
  return inspected;
}

async function checkLive() {
  const targets = [
    ...registry.vendored.map((e) => ({ id: e.id, url: e.upstream, spdx: e.spdx, ref: e.ref })),
    ...registry.pinnedSources.map((e) => ({ id: e.repo, url: e.repo, spdx: e.spdx })),
  ];
  for (const t of targets) {
    const m = /github\.com\/([^/]+\/[^/.]+)/i.exec(t.url);
    if (!m) continue;
    try {
      const data = await github(`repos/${m[1]}/license${t.ref ? `?ref=${encodeURIComponent(t.ref)}` : ''}`);
      const spdx = data?.license?.spdx_id;
      if (!spdx || spdx === 'NOASSERTION') warn(`[live ${t.id}] GitHub could not classify upstream's license; verify by hand.`);
      else if (spdx !== t.spdx) fail(`[live ${t.id}] upstream license at ${t.ref ?? 'HEAD'} is ${spdx}, registry says ${t.spdx}. Review before shipping.`);
    } catch (error) {
      warn(`[live ${t.id}] network check failed: ${error.message}`);
    }
  }
}

// ─────────────────────────────────── main ───────────────────────────────────

const sourceOnly = flag('--source-only');
const listingsOnly = flag('--listings-only') || flag('--app') || flag('--update-lock');
if (!listingsOnly) { checkVendored(); checkUndeclaredAndManifests(); }
let apps = 0;
if (!sourceOnly) apps = await checkListings();
if (flag('--live')) await checkLive();

const ci = process.env.GITHUB_ACTIONS === 'true';
for (const w of warnings) console.warn(`${ci ? '::warning::' : 'WARN  '}${w}`);
for (const f of failures) console.error(`${ci ? '::error::' : 'FAIL  '}${f}`);
if (failures.length) {
  console.error(`\nThird-party license check failed (${failures.length} problem${failures.length > 1 ? 's' : ''}).`);
  process.exit(1);
}
console.log(`Third-party license check passed: ${listingsOnly ? '' : `${registry.vendored.length} vendored source(s), `}${sourceOnly ? '' : `${apps} app(s) inspected (listings + registry), `}${warnings.length} warning(s).`);
