const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const {
  GIT_REVIEW_PACKAGED_CONTRACT,
  TURN_CHANGE_CARD_PACKAGED_CONTRACT,
  PER_TURN_CHANGES_PACKAGED_CONTRACT,
  assertPackagedGitReviewContract,
} = require('./git-review-packaged-contract');

function fixture(contents) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'cortex-git-review-package-'));
  const chunks = path.join(root, 'static', 'chunks', 'app');
  fs.mkdirSync(chunks, { recursive: true });
  fs.writeFileSync(path.join(chunks, 'page-fixture.js'), contents);
  return root;
}

test('accepts a renderer carrying the provider-query Git review contract', (t) => {
  const root = fixture(`${GIT_REVIEW_PACKAGED_CONTRACT};changes-quick-btn;status=1;${TURN_CHANGE_CARD_PACKAGED_CONTRACT};message-change-card;${PER_TURN_CHANGES_PACKAGED_CONTRACT};historyFiles`);
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  assert.equal(assertPackagedGitReviewContract(root).contract, GIT_REVIEW_PACKAGED_CONTRACT);
});

test('rejects an old renderer even when it still has a Git changes button', (t) => {
  const root = fixture('changes-quick-btn;reviewUrl+"?status=1"');
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  assert.throws(() => assertPackagedGitReviewContract(root), /expected exactly one renderer chunk/);
});

test('rejects a marker detached from the actual Git review UI', (t) => {
  const root = fixture(`${GIT_REVIEW_PACKAGED_CONTRACT};${TURN_CHANGE_CARD_PACKAGED_CONTRACT};message-change-card;${PER_TURN_CHANGES_PACKAGED_CONTRACT};historyFiles`);
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  assert.throws(() => assertPackagedGitReviewContract(root), /missing changes-quick-btn/);
});

test('rejects a renderer without the reconciled turn-change card', (t) => {
  const root = fixture(`${GIT_REVIEW_PACKAGED_CONTRACT};changes-quick-btn;status=1;message-change-card;${PER_TURN_CHANGES_PACKAGED_CONTRACT};historyFiles`);
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  assert.throws(() => assertPackagedGitReviewContract(root), /expected one reconciled turn-card chunk/);
});

test('rejects a renderer without durable per-turn hydration', (t) => {
  const root = fixture(`${GIT_REVIEW_PACKAGED_CONTRACT};changes-quick-btn;status=1;${TURN_CHANGE_CARD_PACKAGED_CONTRACT};message-change-card`);
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  assert.throws(() => assertPackagedGitReviewContract(root), /expected one durable per-turn hydration chunk/);
});

test('both platform release paths enforce packaged bytes and exact commit identity', () => {
  const root = path.resolve(__dirname, '..');
  const afterPack = fs.readFileSync(path.join(root, 'electron', 'after-pack.js'), 'utf8');
  const mac = fs.readFileSync(path.join(root, 'release-macos-local.sh'), 'utf8');
  const windows = fs.readFileSync(path.join(root, 'release-windows-local.ps1'), 'utf8');
  assert.match(afterPack, /assertPackagedGitReviewContract\(path\.join\(dest, '\.next'\)\)/);
  assert.match(mac, /verify-git-review-packaged\.mjs "\$APP" --expected-commit "\$COMMIT"/);
  assert.match(mac, /EMBEDDED_COMMIT/);
  assert.match(windows, /verify-git-review-packaged\.mjs \$UnpackedPath --expected-commit \$Commit/);
});
