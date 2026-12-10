import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { assertPackagedGitReviewContract } = require('../electron/git-review-packaged-contract');

const input = path.resolve(process.argv[2] || '.next');
const expectedCommitIndex = process.argv.indexOf('--expected-commit');
const expectedCommit = expectedCommitIndex >= 0 ? process.argv[expectedCommitIndex + 1] : null;
if (expectedCommitIndex >= 0 && !/^[0-9a-f]{40}$/.test(expectedCommit || '')) {
  throw new Error('--expected-commit requires a full lowercase Git SHA');
}
const candidates = [
  input,
  path.join(input, '.next'),
  path.join(input, 'Contents', 'Resources', 'standalone', '.next'),
  path.join(input, 'resources', 'standalone', '.next'),
];
const nextRoot = candidates.find((candidate) => fs.existsSync(path.join(candidate, 'static', 'chunks')));
if (!nextRoot) throw new Error(`No packaged Next renderer found below ${input}`);

const result = assertPackagedGitReviewContract(nextRoot);
const standalone = path.dirname(nextRoot);
let revision = null;
try {
  const version = JSON.parse(fs.readFileSync(path.join(standalone, 'version.json'), 'utf8'));
  revision = { tag: version.tag || null, commit: version.commit || null };
} catch {
  // A normal source build has no release stamp; afterPack still enforces UI bytes.
}
if (expectedCommit && revision?.commit !== expectedCommit) {
  throw new Error(`Packaged Git review contract: commit ${revision?.commit || 'missing'} does not match ${expectedCommit}`);
}
console.log(JSON.stringify({ ok: true, ...result, revision }));
