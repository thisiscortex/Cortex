#!/usr/bin/env node
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const DIRECTORIES = new Set(['dist', 'dist/client', 'out', 'build', '.output/public']);
const MAX_BYTES = 64 * 1024 * 1024;
const MAX_FILES = 10_000;
const MANIFEST = '.openai/hosting.json';
const validProjectId = (value) => typeof value === 'string' && value.length > 0
  && value.length <= 512 && !/[\x00-\x20\x7f]/.test(value);

export function options(argv, allowed) {
  const result = {};
  for (let i = 0; i < argv.length; i += 2) {
    const key = argv[i]?.replace(/^--/, '');
    if (!argv[i]?.startsWith('--') || !allowed.includes(key) || !argv[i + 1] || key in result) {
      throw new Error('Invalid or duplicate arguments.');
    }
    result[key] = argv[i + 1];
  }
  return result;
}

export function absolute(value) {
  if (!value || !path.isAbsolute(value)) throw new Error('An absolute path is required.');
  return path.resolve(value);
}

function regular(file) {
  const stat = fs.lstatSync(file);
  if (!stat.isFile() || stat.isSymbolicLink()) throw new Error('Site assets must be regular files.');
  return stat;
}

function json(file) {
  if (regular(file).size > MAX_BYTES) throw new Error('JSON input is too large.');
  try { return JSON.parse(fs.readFileSync(file, 'utf8')); }
  catch { throw new Error('Invalid JSON file.'); }
}

function directory(file) {
  const stat = fs.lstatSync(file);
  if (!stat.isDirectory() || stat.isSymbolicLink()) throw new Error('Site directories must not be symlinks.');
}

function below(root, relative) {
  const parts = relative.split('/');
  for (let i = 1; i < parts.length; i += 1) directory(path.join(root, ...parts.slice(0, i)));
  return path.join(root, ...parts);
}

export function validate(root) {
  root = absolute(root);
  directory(root);
  const manifest = json(below(root, MANIFEST));
  if (!manifest || typeof manifest !== 'object' || Array.isArray(manifest)
    || Object.keys(manifest).some((key) => !['project_id', 'static'].includes(key))) {
    throw new Error('The static helper supports only project_id and static; use the framework workflow for other settings.');
  }
  if (!manifest.static || typeof manifest.static !== 'object' || Array.isArray(manifest.static)
    || Object.keys(manifest.static).some((key) => key !== 'directory')
    || !DIRECTORIES.has(manifest.static.directory)) {
    throw new Error('static must be an object with directory: dist, dist/client, out, build or .output/public.');
  }
  if (manifest.project_id !== undefined && !validProjectId(manifest.project_id)) throw new Error('Invalid project_id.');
  const files = [MANIFEST];
  let bytes = regular(below(root, MANIFEST)).size;
  function walk(relative) {
    const current = below(root, relative);
    directory(current);
    for (const entry of fs.readdirSync(current, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
      if (entry.name.startsWith('.') || /[\x00-\x1f\x7f\\]/.test(entry.name)
        || /^(?:node_modules|credentials?)(?:\.|$)/i.test(entry.name)
        || /\.(?:pem|key|p12|pfx)$/i.test(entry.name)) throw new Error('Hidden or private assets cannot be published by the static helper.');
      const name = `${relative}/${entry.name}`;
      if (entry.isDirectory()) walk(name);
      else {
        const file = below(root, name);
        bytes += regular(file).size;
        files.push(name);
        if (bytes > MAX_BYTES || files.length > MAX_FILES) throw new Error('Static Site exceeds the helper limits.');
        if (name.endsWith('.json')) json(file);
      }
    }
  }
  walk(manifest.static.directory);
  if (!files.includes(`${manifest.static.directory}/index.html`)) throw new Error('Static output requires index.html.');
  return { root, manifest, files, bytes };
}

/** @param {string} root @param {string | null} [inputJson] */
export function init(root, inputJson = null) {
  root = absolute(root);
  const payload = inputJson ? json(absolute(inputJson)) : { ok: true, message: 'Cortex Sites JSON test' };
  // mkdir without recursive/existing tolerance is the ownership boundary.
  fs.mkdirSync(root);
  fs.mkdirSync(path.join(root, '.openai'));
  fs.mkdirSync(path.join(root, 'dist'));
  fs.writeFileSync(path.join(root, MANIFEST), JSON.stringify({ static: { directory: 'dist' } }, null, 2) + '\n', { flag: 'wx' });
  fs.writeFileSync(path.join(root, 'dist/test.json'), JSON.stringify(payload, null, 2) + '\n', { flag: 'wx' });
  fs.writeFileSync(path.join(root, 'dist/index.html'), '<!doctype html><html lang="en"><head><meta charset="utf-8"><title>JSON test</title></head><body><a href="./test.json">test.json</a></body></html>\n', { flag: 'wx' });
  return validate(root);
}

export function bind(root, projectId) {
  const site = validate(root);
  if (!validProjectId(projectId)) throw new Error('Invalid project_id.');
  if (site.manifest.project_id && site.manifest.project_id !== projectId) throw new Error('Cannot replace an existing project_id.');
  const scratch = fs.mkdtempSync(path.join(site.root, '.openai', '.bind-'));
  try {
    const temp = path.join(scratch, 'hosting.json');
    fs.writeFileSync(temp, JSON.stringify({ ...site.manifest, project_id: projectId }, null, 2) + '\n');
    fs.renameSync(temp, path.join(site.root, MANIFEST));
  } finally { fs.rmSync(scratch, { recursive: true, force: true }); }
  return validate(root);
}

export function git(root, args, extra = {}) {
  return execFileSync('git', args, { cwd: root, env: process.env, stdio: ['ignore', 'pipe', 'pipe'], timeout: 60_000, maxBuffer: MAX_BYTES, ...extra });
}

export function committedSite(site) {
  if (!site.manifest.project_id) throw new Error('Bind the returned project_id before publishing.');
  let gitRoot, commit;
  try {
    gitRoot = fs.realpathSync(git(site.root, ['rev-parse', '--show-toplevel']).toString().trim());
    commit = git(site.root, ['rev-parse', 'HEAD']).toString().trim();
  } catch { throw new Error('An existing committed source checkout is required; the helper never initializes or switches one.'); }
  if (!/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/.test(commit)) throw new Error('Invalid source commit.');
  const prefix = path.relative(gitRoot, fs.realpathSync(site.root)).split(path.sep).join('/');
  if (prefix.startsWith('..') || path.isAbsolute(prefix)) throw new Error('Site must be inside its source checkout.');
  const entries = [];
  for (const file of site.files) {
    const relative = prefix ? `${prefix}/${file}` : file;
    let blob;
    try {
      const mode = git(gitRoot, ['ls-tree', commit, '--', relative]).toString();
      if (!/^100(?:644|755) blob /.test(mode)) throw new Error('Not a regular committed asset.');
      blob = git(site.root, ['show', `${commit}:${relative}`]);
    } catch { throw new Error('Every Site asset must be committed as a regular file before publishing.'); }
    if (!blob.equals(fs.readFileSync(below(site.root, file)))) throw new Error('Site assets differ from HEAD; commit only the requested Site changes before publishing.');
    entries.push({ file, blob });
  }
  return { commit, entries };
}

export function archivePath(site, archive) {
  archive = absolute(archive);
  const relative = path.relative(site.root, archive);
  if (!relative.startsWith(`..${path.sep}`) && relative !== '..' && !path.isAbsolute(relative)) {
    throw new Error('The archive must be outside the Site directory.');
  }
  if (fs.existsSync(archive)) throw new Error('Archive already exists; choose a new path.');
  directory(path.dirname(archive));
  return archive;
}

export function packageSite(site, source, archive) {
  archive = archivePath(site, archive);
  const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'cortex-site-package-'));
  try {
    const staged = path.join(scratch, 'site');
    for (const { file, blob } of source.entries) {
      const dest = path.join(staged, file);
      fs.mkdirSync(path.dirname(dest), { recursive: true });
      fs.writeFileSync(dest, blob);
    }
    const stagedSite = validate(staged);
    const tar = path.join(scratch, 'site.tar.gz');
    execFileSync('tar', ['-czf', tar, '-C', staged, '--', MANIFEST, stagedSite.manifest.static.directory], {
      stdio: ['ignore', 'pipe', 'pipe'], timeout: 30_000,
      env: { ...process.env, COPYFILE_DISABLE: '1' },
    });
    fs.copyFileSync(tar, archive, fs.constants.COPYFILE_EXCL);
    return { project_id: site.manifest.project_id, commit_sha: source.commit, archive };
  } finally { fs.rmSync(scratch, { recursive: true, force: true }); }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const action = process.argv[2];
    const args = options(process.argv.slice(3), ['directory', 'json', 'project-id', 'archive']);
    const root = absolute(args.directory);
    let site;
    if (action === 'init') site = init(root, args.json);
    else if (action === 'bind') site = bind(root, args['project-id']);
    else if (action === 'validate' || action === 'package') site = validate(root);
    else throw new Error('Use init, bind, validate or package.');
    const result = action === 'package' ? packageSite(site, committedSite(site), args.archive)
      : { directory: site.root, project_id: site.manifest.project_id ?? null, static: site.manifest.static, file_count: site.files.length };
    process.stdout.write(JSON.stringify(result) + '\n');
  } catch (error) {
    process.stderr.write(JSON.stringify({ error: error.code ? 'Static Site filesystem operation failed.' : error.message }) + '\n');
    process.exitCode = 1;
  }
}
