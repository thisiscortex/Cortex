import fs from 'node:fs';
import { execFileSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';

export function repository(value) {
  if (typeof value !== 'string' || !/^[\w.-]+\/[\w.-]+$/.test(value)
    || value.split('/').some(part => part === '.' || part === '..')) {
    throw new Error('Expected a GitHub owner/repository');
  }
  return value;
}

const profilePath = new URL('../products/w3i/profile.json', import.meta.url);
export function w3iRepository(profile = JSON.parse(fs.readFileSync(profilePath, 'utf8'))) {
  if (profile.id !== 'w3i') throw new Error('Product profile mismatch');
  return repository(profile.release.distributionRepository);
}

export function validatePublicDist(expected, info, source) {
  if (repository(expected).toLowerCase() === repository(source).toLowerCase()
    || info.full_name?.toLowerCase() !== expected.toLowerCase() || info.private !== false
    || info.permissions?.push !== true || info.default_branch !== 'main') {
    throw new Error(`Expected a separate writable public repository at ${expected}. Check ownership, visibility, main branch and token access.`);
  }
}

export function checkRemote(source, repo = w3iRepository()) {
  const gh = (...args) => execFileSync('gh', ['api', ...args], { encoding: 'utf8' });
  validatePublicDist(repo, JSON.parse(gh('repos/' + repo)), source);
  gh('repos/' + repo + '/commits/main', '--jq', '.sha');
}

// Standalone downloads cannot import the checkout's profile. Update their
// embedded defaults and the documented bootstrap command in the same operation.
export function syncInstallers(write = false, root = new URL('../', import.meta.url)) {
  const repo = w3iRepository(JSON.parse(fs.readFileSync(new URL('products/w3i/profile.json', root), 'utf8')));
  const shell = fs.readFileSync(new URL('install.sh', root), 'utf8');
  if (!shell.includes('APP_NAME="W3I"')) throw new Error('Run installer sync from w3i-main');
  for (const name of ['install.sh', 'install.ps1', 'README.md']) {
    const file = new URL(name, root);
    const text = fs.readFileSync(file, 'utf8');
    const next = text.replace(/^W3I_DIST="[\w.-]+\/[\w.-]+"/m, 'W3I_DIST="' + repo + '"')
      .replace(/^\$W3iDist = '[\w.-]+\/[\w.-]+'/m, "$W3iDist = '" + repo + "'")
      .replace(/https:\/\/github\.com\/[\w.-]+\/[\w.-]+\/releases\/latest\/download\/install\.(sh|ps1)/g,
        'https://github.com/' + repo + '/releases/latest/download/install.$1');
    if (name === 'README.md'
      ? !['sh', 'ps1'].every(ext => next.includes('https://github.com/' + repo + '/releases/latest/download/install.' + ext))
      : !next.includes(name === 'install.sh' ? 'W3I_DIST="' + repo + '"' : "$W3iDist = '" + repo + "'")) {
      throw new Error('Missing W3I distribution default in ' + name);
    }
    if (text !== next) {
      if (!write) throw new Error('Stale ' + name + '. Run node scripts/release-repository.mjs --sync');
      fs.writeFileSync(file, next);
    }
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const mode = process.argv[2];
  if (mode === '--sync' || mode === '--check') syncInstallers(mode === '--sync');
  else if (mode === '--check-public') {
    syncInstallers();
    checkRemote(process.env.GITHUB_REPOSITORY);
  } else if (mode) throw new Error('Unknown repository check');
  console.log(w3iRepository());
}
