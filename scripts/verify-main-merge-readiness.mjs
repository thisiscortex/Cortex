import { spawnSync } from 'node:child_process';

const upstream = process.argv[2] || 'origin/main';

function git(args, allowFailure = false) {
  const result = spawnSync('git', args, { encoding: 'utf8' });
  if (!allowFailure && result.status !== 0) {
    throw new Error(result.stderr.trim() || `git ${args.join(' ')} failed`);
  }
  return result;
}

git(['rev-parse', '--verify', upstream]);
const base = git(['merge-base', 'HEAD', upstream]).stdout.trim();
const branchFiles = new Set(git(['diff', '--name-only', `${base}..HEAD`]).stdout.trim().split('\n').filter(Boolean));
const upstreamFiles = new Set(git(['diff', '--name-only', `${base}..${upstream}`]).stdout.trim().split('\n').filter(Boolean));
const bothModified = [...branchFiles].filter((file) => upstreamFiles.has(file)).sort();
console.log(JSON.stringify({ upstream, mergeBase: base, bothModified }, null, 2));

const rehearsal = git(['merge-tree', '--write-tree', 'HEAD', upstream], true);
if (rehearsal.status !== 0) {
  process.stderr.write(rehearsal.stdout);
  process.stderr.write(rehearsal.stderr);
  throw new Error(`Merge rehearsal with ${upstream} found conflicts.`);
}
console.log(`Merge rehearsal with ${upstream} is clean.`);
