// Release-candidate protocol shared by release-macos-local.sh and
// release-windows-local.ps1. A release starts as a draft ("release candidate")
// that each platform's script finds or creates before it builds, uploads its
// assets into, and offers to publish when it finishes. The draft is published
// only once every required platform's assets are present, so users never get a
// release that is missing an operating system. Drafts are invisible to the
// app updater and installers (`/releases/latest` and anonymous API reads skip
// them).
//
// Usage (the GitHub token on stdin, so no child process inherits it; one JSON
// line on stdout, `{"error": "..."}` with exit status 1 on failure):
//   node scripts/release-candidate.mjs open --repo R --tag T --target C
//        --source-repo S --commit SHA --prerelease true|false
//        --platform macos|windows --conflicts a,b
//   node scripts/release-candidate.mjs asset --repo R --id ID --name N
//   node scripts/release-candidate.mjs finalize --repo R --id ID --tag T --product P
//        --require macos,windows --prerelease true|false
//        [--make-latest true|false] [--installers true|false]
//   --make-latest false publishes without moving the repository's Latest badge. A
//   repository that releases two products (Cortex and W3I share Cortex-AI) has only
//   one Latest, so the product that does not own it publishes with false and is
//   found by its tag prefix. Default true.
//   --installers false does not wait for the graphical installers (.dmg/.exe). A
//   private repository cannot serve them to anonymous downloads. Default: required
//   unless the release is a prerelease.
import crypto from 'node:crypto';
import { pathToFileURL } from 'node:url';
import path from 'node:path';

// Fixed hosts: the token is never sent anywhere the environment could choose.
const API = 'https://api.github.com';
const UPLOADS = 'https://uploads.github.com';
export const PLATFORMS = ['macos', 'windows'];

// Built here rather than passed in so no shell (or a Windows .cmd shim) ever
// sees the `<!-- -->` markup on a command line. Retry and the other platform's
// run are accepted only while the release body carries this exact marker.
export function sourceMarker(sourceRepo, commit) {
  return `<!-- cortex-builder-source ${sourceRepo}@${commit} -->`;
}
export function releaseBody(sourceRepo, commit) {
  return `Cortex build from https://github.com/${sourceRepo}/commit/${commit}\n\n${sourceMarker(sourceRepo, commit)}`;
}

// The website's download buttons link releases/latest/download/<installer>, so
// a production release is complete only with both graphical installers. They
// are named per product (Cortex-Installer.dmg, W3I-Installer.dmg).
export const installerAsset = (platform, product) => `${product}-Installer.${platform === 'macos' ? 'dmg' : 'exe'}`;

export function platformAssetsComplete(platform, product, names, { installers = false } = {}) {
  const has = (name) => names.has(name);
  const installer = installers ? [installerAsset(platform, product)] : [];
  if (platform === 'macos') {
    // install.sh is uploaded last, so its presence means the run finished.
    return [`${product}-arm64.zip`, `${product}-x64.zip`, 'support.tar.gz', ...installer, 'install.sh'].filter((name) => !has(name));
  }
  if (platform === 'windows') {
    // installer-artifacts.json is uploaded last for the same reason.
    const missing = ['support.tar.gz', 'install.ps1', ...installer, 'installer-artifacts.json'].filter((name) => !has(name));
    const zip = new RegExp(`^${product.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}-win-[a-z0-9]+\\.zip$`);
    if (![...names].some((name) => zip.test(name))) missing.unshift(`${product}-win-<arch>.zip`);
    return missing;
  }
  throw new Error(`unknown platform ${platform}`);
}

function client(token, fetchImpl = fetch) {
  async function request(method, url, { body, headers = {}, raw = false } = {}) {
    const response = await fetchImpl(url.startsWith('http') ? url : `${API}${url}`, {
      method,
      headers: {
        Authorization: `Bearer ${token}`,
        Accept: 'application/vnd.github+json',
        'X-GitHub-Api-Version': '2022-11-28',
        ...(body !== undefined && !Buffer.isBuffer(body) ? { 'Content-Type': 'application/json' } : {}),
        ...headers,
      },
      body: body === undefined ? undefined : Buffer.isBuffer(body) ? body : JSON.stringify(body),
      redirect: 'follow',
    });
    if (!response.ok) {
      const text = await response.text().catch(() => '');
      throw Object.assign(new Error(`${method} ${url} failed: ${response.status} ${text.slice(0, 300)}`), { status: response.status });
    }
    if (raw) return Buffer.from(await response.arrayBuffer());
    if (response.status === 204) return null;
    return response.json();
  }
  return { request };
}

// Drafts are not addressable through /releases/tags/{tag}; list them instead.
async function releasesForTag(gh, repo, tag) {
  const found = [];
  for (let page = 1; page <= 10; page++) {
    const batch = await gh.request('GET', `/repos/${repo}/releases?per_page=100&page=${page}`);
    found.push(...batch.filter((release) => release.tag_name === tag));
    if (batch.length < 100) break;
  }
  return found;
}

export async function openCandidate(gh, options) {
  const { repo, tag, target, marker, body, prerelease, platform, conflicts } = options;
  const owned = (release) => (release.body || '').includes(marker);
  const checkChannel = (release) => {
    if (release.prerelease !== prerelease) throw new Error(`release ${tag} belongs to a different production/development channel`);
  };
  let releases = await releasesForTag(gh, repo, tag);
  const published = releases.filter((release) => !release.draft);
  if (published.length) {
    const release = published[0];
    if (!owned(release)) throw new Error(`release ${tag} does not belong to this source commit (${marker})`);
    checkChannel(release);
    const existing = release.assets.map((asset) => asset.name).filter((name) => conflicts.includes(name));
    if (existing.length) throw new Error(`Release ${tag} is already published with ${platform} assets (${existing.join(', ')}); use a new tag.`);
    console.error(`Release ${tag} is already published without ${platform} assets; attaching them.`);
    return { id: release.id, draft: false, created: false, url: release.html_url };
  }
  const foreign = releases.filter((release) => !owned(release));
  if (foreign.length) {
    throw new Error(`A draft release for ${tag} was made from another commit (release ${foreign.map((r) => r.id).join(', ')}). `
      + `The tag probably moved: delete that draft with \`gh release delete ${tag} --repo ${repo}\` or use a new tag.`);
  }
  releases.forEach(checkChannel);
  let created = null;
  if (!releases.length) {
    created = await gh.request('POST', `/repos/${repo}/releases`, {
      body: { tag_name: tag, target_commitish: target, name: `${tag} (release candidate)`, body, draft: true, prerelease },
    });
    // Two platforms that start together can each create a draft. Both re-list
    // and keep the oldest, so they converge on one candidate.
    releases = (await releasesForTag(gh, repo, tag)).filter((release) => release.draft && owned(release));
    if (!releases.some((release) => release.id === created.id)) releases.push(created);
  }
  const keep = releases.reduce((oldest, release) => (release.id < oldest.id ? release : oldest));
  if (created && created.id !== keep.id) {
    await gh.request('DELETE', `/repos/${repo}/releases/${created.id}`);
    console.error(`Another run opened the release candidate for ${tag} first; using release ${keep.id}.`);
  } else if (created) {
    console.error(`Opened release candidate ${tag} (draft release ${keep.id}).`);
  } else {
    console.error(`Joining release candidate ${tag} (draft release ${keep.id}).`);
  }
  return { id: keep.id, draft: true, created: Boolean(created && created.id === keep.id), url: keep.html_url };
}

async function assetSha256(gh, repo, asset) {
  const digest = /^sha256:([0-9a-f]{64})$/.exec(asset.digest || '');
  if (digest) return digest[1];
  const bytes = await gh.request('GET', `/repos/${repo}/releases/assets/${asset.id}`, { headers: { Accept: 'application/octet-stream' }, raw: true });
  return crypto.createHash('sha256').update(bytes).digest('hex');
}

async function uploadBuffer(gh, repo, release, name, bytes, label) {
  for (const asset of release.assets.filter((item) => item.name === name)) {
    await gh.request('DELETE', `/repos/${repo}/releases/assets/${asset.id}`);
  }
  const query = new URLSearchParams({ name, ...(label ? { label } : {}) });
  return gh.request('POST', `${UPLOADS}/repos/${repo}/releases/${release.id}/assets?${query}`, {
    body: bytes,
    headers: { 'Content-Type': 'application/octet-stream' },
  });
}

// installer-artifacts.json is written by the Windows run, but support.tar.gz is
// shared and may come from the macOS run. Before anything is published, make
// every declared checksum match the asset actually on the release: only the
// support entry may be rewritten; any other mismatch stops the release.
async function reconcileWindowsChecksums(gh, repo, release) {
  const byName = new Map(release.assets.map((asset) => [asset.name, asset]));
  const declaredAsset = byName.get('installer-artifacts.json');
  const text = (await gh.request('GET', `/repos/${repo}/releases/assets/${declaredAsset.id}`, {
    headers: { Accept: 'application/octet-stream' }, raw: true,
  })).toString('utf8').replace(/^﻿/, '');
  const declared = JSON.parse(text);
  let changed = false;
  for (const [name, expected] of Object.entries(declared)) {
    const asset = byName.get(name);
    if (!asset) throw new Error(`installer-artifacts.json lists ${name}, which is not on the release`);
    const actual = await assetSha256(gh, repo, asset);
    if (actual === String(expected).toLowerCase()) continue;
    if (name !== 'support.tar.gz') throw new Error(`${name} on the release does not match installer-artifacts.json; rerun the Windows release`);
    declared[name] = actual;
    changed = true;
  }
  if (!changed) return false;
  await uploadBuffer(gh, repo, release, 'installer-artifacts.json', Buffer.from(`${JSON.stringify(declared, null, 2)}\n`), declaredAsset.label || undefined);
  console.error('installer-artifacts.json: updated the support.tar.gz checksum to the shared bundle on the release.');
  return true;
}

const versionParts = (tag) => (/v(\d+)\.(\d+)\.(\d+)$/.exec(tag || '') || []).slice(1).map(Number);
function isNewerTag(tag, than) {
  const [a, b] = [versionParts(tag), versionParts(than)];
  if (a.length !== 3) return false;
  if (b.length !== 3) return true;
  for (let index = 0; index < 3; index++) if (a[index] !== b[index]) return a[index] > b[index];
  return false;
}

// A release published before the release candidate existed (an older Windows
// script created it directly) is not Latest; promote it once complete, but
// never above a newer release.
async function promoteIfLatest(gh, repo, release, tag) {
  let latest = null;
  try {
    latest = await gh.request('GET', `/repos/${repo}/releases/latest`);
  } catch (error) {
    if (error.status !== 404) throw error;
  }
  if (latest && (latest.id === release.id || !isNewerTag(tag, latest.tag_name))) return release;
  console.error(`Marking ${tag} as the latest release.`);
  return gh.request('PATCH', `/repos/${repo}/releases/${release.id}`, { body: { make_latest: 'true' } });
}

export async function finalizeCandidate(gh, { repo, id, tag, product, require: required, prerelease, makeLatest = true, installers = !prerelease }) {
  let release = await gh.request('GET', `/repos/${repo}/releases/${id}`);
  const names = new Set(release.assets.filter((asset) => asset.state === 'uploaded').map((asset) => asset.name));
  const missing = Object.fromEntries(PLATFORMS.map((platform) => [platform, platformAssetsComplete(platform, product, names, { installers })]));
  if (!missing.windows.length) {
    if (await reconcileWindowsChecksums(gh, repo, release)) release = await gh.request('GET', `/repos/${repo}/releases/${id}`);
  }
  const waiting = required.filter((platform) => missing[platform].length);
  if (waiting.length) {
    if (release.draft) {
      console.error(`Release candidate ${tag} stays a draft until ${waiting.join(' and ')} finish${waiting.length > 1 ? '' : 'es'} `
        + `(missing ${waiting.map((platform) => missing[platform].join(', ')).join('; ')}). The last platform to finish publishes it.`);
    }
    return { published: !release.draft, waiting, url: release.html_url };
  }
  if (release.draft) {
    release = await gh.request('PATCH', `/repos/${repo}/releases/${id}`, {
      body: { draft: false, name: tag, make_latest: prerelease || !makeLatest ? 'false' : 'true' },
    });
    console.error(`Published ${tag}${prerelease ? ' as a prerelease' : makeLatest ? ' as the latest release' : ' (not marked Latest)'}.`);
  } else if (!prerelease && makeLatest) {
    release = await promoteIfLatest(gh, repo, release, tag);
  }
  return { published: true, waiting: [], url: release.html_url };
}

function parseArgs(argv) {
  const options = {};
  for (let index = 0; index < argv.length; index += 2) {
    const key = argv[index];
    if (!key?.startsWith('--') || argv[index + 1] === undefined) throw new Error(`invalid argument ${key}`);
    options[key.slice(2)] = argv[index + 1];
  }
  return options;
}

const bool = (value, name) => {
  if (value !== 'true' && value !== 'false') throw new Error(`--${name} must be true or false`);
  return value === 'true';
};
const list = (value) => String(value || '').split(',').map((item) => item.trim()).filter(Boolean);

async function readStdin() {
  if (process.stdin.isTTY) return '';
  let text = '';
  for await (const chunk of process.stdin) text += chunk;
  return text.trim();
}

export async function main(argv, { token, fetchImpl } = {}) {
  const [command, ...rest] = argv;
  const options = parseArgs(rest);
  if (!token) throw new Error('a GitHub token is required on stdin');
  if (!/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(options.repo || '')) throw new Error('--repo must be owner/name');
  const gh = client(token, fetchImpl);
  if (command === 'open') {
    if (!PLATFORMS.includes(options.platform)) throw new Error('--platform must be macos or windows');
    for (const key of ['tag', 'target', 'source-repo', 'commit']) if (!options[key]) throw new Error(`--${key} is required`);
    if (!/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(options['source-repo'])) throw new Error('--source-repo must be owner/name');
    if (!/^[0-9a-f]{40}$/.test(options.commit)) throw new Error('--commit must be a full commit SHA');
    return openCandidate(gh, {
      ...options,
      marker: sourceMarker(options['source-repo'], options.commit),
      body: releaseBody(options['source-repo'], options.commit),
      prerelease: bool(options.prerelease, 'prerelease'),
      conflicts: list(options.conflicts),
    });
  }
  if (command === 'asset') {
    const release = await gh.request('GET', `/repos/${options.repo}/releases/${options.id}`);
    return release.assets.find((asset) => asset.name === options.name && asset.state === 'uploaded') || null;
  }
  if (command === 'finalize') {
    const required = list(options.require);
    if (!required.length || required.some((platform) => !PLATFORMS.includes(platform))) throw new Error('--require must list macos and/or windows');
    if (!options.tag || !options.product) throw new Error('--tag and --product are required');
    const optional = (value, name) => (value === undefined ? undefined : bool(value, name));
    return finalizeCandidate(gh, {
      ...options,
      require: required,
      prerelease: bool(options.prerelease, 'prerelease'),
      makeLatest: optional(options['make-latest'], 'make-latest'),
      installers: optional(options.installers, 'installers'),
    });
  }
  throw new Error(`unknown command ${command}; expected open, asset or finalize`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  readStdin().then((token) => main(process.argv.slice(2), { token })).then(
    (result) => console.log(JSON.stringify(result)),
    (error) => {
      console.error(error.message);
      console.log(JSON.stringify({ error: error.message }));
      process.exit(1);
    },
  );
}
