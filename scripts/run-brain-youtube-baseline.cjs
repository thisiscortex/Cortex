'use strict';
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { spawnSync } = require('node:child_process');

const repo = path.resolve(__dirname, '..');
const argv = process.argv.slice(2);
if (argv.length !== 2 || argv[0] !== '--out') throw new Error('Usage: node scripts/run-brain-youtube-baseline.cjs --out <new snapshot directory>');
const out = path.resolve(repo, argv[1]);
const planRoot = path.join(repo, 'plans', 'brain-youtube-video-input');
if (!out.startsWith(planRoot + path.sep)) throw new Error('Snapshot must live beneath plans/brain-youtube-video-input/.');
if (fs.existsSync(out)) throw new Error('Refusing to overwrite an existing snapshot. Choose a new directory.');
fs.mkdirSync(out, { recursive: true });
const sha = data => crypto.createHash('sha256').update(data).digest('hex');
const git = args => spawnSync('git', args, { cwd: repo, encoding: 'utf8' }).stdout?.trim() || '';
const subjects = [
  'lib/perspectives/youtube.ts', 'lib/perspectives/types.ts', 'lib/perspectives/build.ts',
  'lib/perspectives/jobs.ts', 'lib/perspectives/compiler.ts',
  'components/perspectives/PerspectiveManager.tsx', 'components/perspectives/PerspectiveController.tsx',
  'components/perspectives/usePerspectiveState.ts', 'components/perspectives/useBrainBuilds.ts',
  'components/perspectives/YoutubeSourcePane.tsx', 'components/perspectives/useYoutubeSource.ts',
  'app/api/perspectives/youtube/resolve/route.ts',
  'components/perspectives/perspectives.module.css', 'app/api/perspectives/youtube/scan/route.ts',
  'app/api/perspectives/route.ts', 'app/api/session/[slug]/[sessionId]/perspective/builds/route.ts',
  'lib/cortex-tools/brains.ts', 'lib/cortex-tools/contract.ts', 'scripts/cortex-mcp/core-tools.mjs',
];
const testPaths = [
  'tests/perspectives/youtube-channel-baseline.test.ts',
  'tests/perspectives/youtube-api-mcp-baseline.test.ts',
  'tests/perspectives/youtube-ui-baseline.fixture.tsx',
  'tests/perspectives/youtube-build-baseline.test.ts',
  'tests/perspectives/youtube-video-api-mcp.test.ts',
  'scripts/verify-youtube-ui-baseline.cjs', 'scripts/verify-brain-build.ts',
  'scripts/run-brain-youtube-baseline.cjs',
];
const hashes = paths => Object.fromEntries(paths.map(file => [file, sha(fs.readFileSync(path.join(repo, file)))]));
const before = hashes(subjects);
const testHashes = hashes(testPaths);
const startedAt = new Date().toISOString();
const metadata = {
  head: git(['rev-parse', 'HEAD']), branch: git(['branch', '--show-current']),
  workingTreeBefore: git(['status', '--short']), node: process.version,
  bun: spawnSync('bun', ['--version'], { encoding: 'utf8' }).stdout?.trim(),
  platform: process.platform, architecture: process.arch,
};
const decode = value => value.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n))).replace(/&amp;/g, '&');
function junitCases(xml) {
  const rows = [];
  for (const match of xml.matchAll(/<testcase\b([^>]*?)(?:\/>|>([\s\S]*?)<\/testcase>)/g)) {
    const attrs = Object.fromEntries([...match[1].matchAll(/([\w-]+)="([^"]*)"/g)].map(m => [m[1], decode(m[2])]));
    const body = match[2] || '';
    const failure = /<(?:failure|error)\b/.test(body);
    const skipped = /<skipped\b/.test(body);
    const status = failure ? 'fail' : skipped ? /future|todo/i.test(attrs.name + ' ' + body) ? 'todo' : 'skip' : 'pass';
    const error = failure ? decode(body.replace(/<[^>]+>/g, '').replace(/<!\[CDATA\[|\]\]>/g, '')).trim() : undefined;
    rows.push({ id: `${attrs.classname || 'unit'}::${attrs.name}`, status, ...(error ? { error } : {}) });
  }
  return rows;
}
function run(id, executable, args, parser) {
  const began = Date.now();
  const result = spawnSync(executable, args, { cwd: repo, encoding: 'utf8', timeout: 90_000, maxBuffer: 8 * 1024 * 1024 });
  const stdout = `${id}.stdout.log`, stderr = `${id}.stderr.log`;
  fs.writeFileSync(path.join(out, stdout), result.stdout || '');
  fs.writeFileSync(path.join(out, stderr), result.stderr || '');
  let cases;
  try { cases = parser(result); }
  catch (error) { cases = [{ id: `${id}.harness`, status: 'fail', error: String(error) }]; }
  if (!cases.length) cases = [{ id: `${id}.harness`, status: 'fail', error: 'No test cases reported.' }];
  if (result.status !== 0 && !cases.some(row => row.status === 'fail')) cases.push({ id: `${id}.process`, status: 'fail', error: result.error?.message || `Process exited ${result.status}; signal ${result.signal || 'none'}.` });
  return { id, command: [executable, ...args], exitCode: result.status, signal: result.signal, durationMs: Date.now() - began, stdout, stderr, cases };
}
const groups = [];
for (const [id, file] of [['youtube-channel', 'tests/perspectives/youtube-channel-baseline.test.ts'], ['youtube-api-mcp', 'tests/perspectives/youtube-api-mcp-baseline.test.ts'], ['youtube-build', 'tests/perspectives/youtube-build-baseline.test.ts'], ['youtube-video-api-mcp', 'tests/perspectives/youtube-video-api-mcp.test.ts']]) {
  const report = path.join(out, `${id}.junit.xml`);
  groups.push(run(id, 'bun', ['test', file, '--timeout', '15000', '--reporter=junit', '--reporter-outfile', report], () => junitCases(fs.readFileSync(report, 'utf8'))));
}
const uiReport = path.join(out, 'youtube-ui.cases.json');
groups.push(run('youtube-ui', process.execPath, ['scripts/verify-youtube-ui-baseline.cjs', '--result', uiReport], () => JSON.parse(fs.readFileSync(uiReport, 'utf8')).cases));
groups.push(run('shared-build-jobs', 'bun', ['scripts/verify-brain-build.ts'], result => [{ id: 'regression.shared_build_jobs', status: result.status === 0 ? 'pass' : 'fail', ...(result.status === 0 ? {} : { error: result.error?.message || (result.stderr || '').slice(-4000) }) }]));
const after = hashes(subjects);
const changedSubjects = subjects.filter(file => before[file] !== after[file]);
const changedTests = testPaths.filter(file => testHashes[file] !== hashes([file])[file]);
const cases = groups.flatMap(group => group.cases);
const summary = Object.fromEntries(['pass', 'fail', 'todo', 'skip'].map(status => [status, cases.filter(row => row.status === status).length]));
const result = {
  schemaVersion: 1, purpose: 'Pre-implementation YouTube Brain baseline; no production behavior changes.',
  startedAt, finishedAt: new Date().toISOString(), metadata,
  executionPolicy: 'One invocation per listed group, separate processes; no reruns or retries.',
  sourceStable: changedSubjects.length === 0 && changedTests.length === 0,
  changedSubjects, changedTests, sourceHashes: before, sourceHashesAfter: after, testHashes,
  groups, summary,
};
fs.writeFileSync(path.join(out, 'result.json'), JSON.stringify(result, null, 2) + '\n');
const failures = cases.filter(row => row.status === 'fail');
const text = [
  '# YouTube Brain baseline snapshot', '',
  `- Started: ${startedAt}`, `- Finished: ${result.finishedAt}`, `- HEAD: ${metadata.head}`, `- Branch: ${metadata.branch}`,
  `- Source/tests stable during run: ${result.sourceStable}`,
  `- Result: ${summary.pass} PASS, ${summary.fail} FAIL, ${summary.todo} TODO, ${summary.skip} SKIP`,
  '', 'One coordinated run; each group ran once in an isolated process. This is a pre-implementation snapshot, not a claim that single-video support exists.',
  '', '| Group | Exit | PASS | FAIL | TODO/SKIP |', '| --- | ---: | ---: | ---: | ---: |',
  ...groups.map(g => `| ${g.id} | ${g.exitCode} | ${g.cases.filter(c => c.status === 'pass').length} | ${g.cases.filter(c => c.status === 'fail').length} | ${g.cases.filter(c => ['todo', 'skip'].includes(c.status)).length} |`),
  '', '## Failures', '', ...failures.map(c => `- **${c.id}**: ${String(c.error || c.details || '').replace(/\n/g, ' ').slice(0, 1600)}`),
  '', 'Raw JUnit, per-case UI JSON and stdout/stderr accompany result.json. Source/test SHA-256 values identify the exact baseline; do not overwrite this directory.', '',
];
fs.writeFileSync(path.join(out, 'SUMMARY.md'), text.join('\n'));
console.log(JSON.stringify({ snapshot: path.relative(repo, out), ...summary, sourceStable: result.sourceStable }));
process.exitCode = summary.fail || !result.sourceStable ? 1 : 0;
