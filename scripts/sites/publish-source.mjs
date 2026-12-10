#!/usr/bin/env node
import readline from 'node:readline';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { absolute, archivePath, committedSite, git, options, packageSite, validate } from './static-site.mjs';

export function pushSource(site, source, credential) {
  let remote;
  try { remote = new URL(credential?.remote_url); } catch { throw new Error('Missing source repository credential.'); }
  if (remote.protocol !== 'https:' || remote.username || remote.password || remote.search || remote.hash
    || credential.auth_mode !== 'http_extra_header' || typeof credential.token !== 'string'
    || !credential.token || /[\r\n\x00]/.test(credential.token)
    || typeof credential.branch !== 'string' || !credential.branch || credential.branch.startsWith('-')) {
    throw new Error('Invalid source repository credential.');
  }
  try { git(site.root, ['check-ref-format', `refs/heads/${credential.branch}`]); }
  catch { throw new Error('Invalid source repository target branch.'); }
  // A public remote URL/ref may appear in argv. The token only exists in the
  // Git child's environment, never argv, disk, logs or returned errors.
  const env = {
    ...process.env, GIT_TERMINAL_PROMPT: '0',
    GIT_CONFIG_COUNT: '3',
    GIT_CONFIG_KEY_0: 'http.extraHeader', GIT_CONFIG_VALUE_0: `Authorization: Bearer ${credential.token}`,
    GIT_CONFIG_KEY_1: 'credential.helper', GIT_CONFIG_VALUE_1: '',
    GIT_CONFIG_KEY_2: 'http.followRedirects', GIT_CONFIG_VALUE_2: 'false',
  };
  for (const key of Object.keys(env)) if (key.startsWith('GIT_TRACE') || key === 'GIT_CURL_VERBOSE') delete env[key];
  for (const key of ['GIT_CONFIG_PARAMETERS', 'GIT_ASKPASS', 'SSH_ASKPASS']) delete env[key];
  env.GIT_TRACE_REDACT = '1';
  try { git(site.root, ['push', '--', remote.href, `${source.commit}:refs/heads/${credential.branch}`], { env }); }
  catch { throw new Error('Source push failed or its result is unknown; reconcile the same Site before retrying.'); }
}

async function credentialFromStdin() {
  // Match the official Sites workflow: hide the tty's credential input.
  if (process.stdin.isTTY) process.stdin.setRawMode(true);
  process.stdout.write('Ready for Sites credential JSON on stdin (input is hidden).\n');
  const reader = readline.createInterface({ input: process.stdin, terminal: false });
  try {
    for await (const line of reader) {
      if (Buffer.byteLength(line) > 64 * 1024) throw new Error('Credential input is too large.');
      try { return JSON.parse(line).credential; } catch { throw new Error('Invalid credential input.'); }
    }
    throw new Error('Credential input required.');
  } finally {
    reader.close();
    if (process.stdin.isTTY) process.stdin.setRawMode(false);
    process.stdin.pause();
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) try {
  const args = options(process.argv.slice(2), ['directory', 'archive']);
  const site = validate(absolute(args.directory));
  const source = committedSite(site);
  const archive = archivePath(site, args.archive);
  const credential = await credentialFromStdin();
  pushSource(site, source, credential);
  process.stdout.write(JSON.stringify(packageSite(site, source, archive)) + '\n');
} catch (error) {
  process.stderr.write(JSON.stringify({ error: error.code ? 'Source preparation failed.' : error.message }) + '\n');
  process.exitCode = 1;
}
