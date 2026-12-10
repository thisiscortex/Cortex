import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { releaseNotesToText } from '../components/whats-new/releaseNotesText';
import notesFile from '../release-notes.json';
import {
  MAX_RELEASES, readLastSeenTag, resolveWhatsNew, sanitizeReleases, whatsNewForBuild, writeLastSeenTag,
  type ReleaseNote,
} from '../lib/release-notes';

const note = (tag: string): ReleaseNote => ({ tag, items: [{ kind: 'new', text: { en: `n${tag}` } }] });
const all = ['1.0.210', '1.0.212', '1.0.214', '1.0.215', '1.0.216'].map(note);
const ok = (name: string) => console.log(`  ok  ${name}`);

// Decision table.
assert.deepEqual(resolveWhatsNew({ current: '', lastSeen: '1.0.1', releases: all }), { action: 'none' });
assert.deepEqual(resolveWhatsNew({ current: 'dev', lastSeen: null, releases: all }), { action: 'none' });
assert.deepEqual(resolveWhatsNew({ current: 'cortex-v1.0.216', lastSeen: null, releases: all }), { action: 'record' });
assert.deepEqual(resolveWhatsNew({ current: '1.0.216', lastSeen: 'cortex-v1.0.216', releases: all }), { action: 'none' });
assert.deepEqual(resolveWhatsNew({ current: '1.0.210', lastSeen: '1.0.216', releases: all }), { action: 'record' });
assert.deepEqual(resolveWhatsNew({ current: '1.0.217', lastSeen: '1.0.216', releases: all }), { action: 'record' }, 'no notes for the gap');
ok('dev/first install/same/rollback/no-notes never show a popup');

const shown = resolveWhatsNew({ current: '1.0.216', lastSeen: '1.0.211', releases: all });
assert.equal(shown.action, 'show');
assert.deepEqual((shown as { releases: ReleaseNote[] }).releases.map((r) => r.tag), ['1.0.216', '1.0.215', '1.0.214', '1.0.212'].slice(0, MAX_RELEASES));
const skipOne = resolveWhatsNew({ current: '1.0.215', lastSeen: '1.0.214', releases: all });
assert.deepEqual((skipOne as { releases: ReleaseNote[] }).releases.map((r) => r.tag), ['1.0.215'], 'notes newer than the running build are not shown');
ok('shows only notes in (lastSeen, current], newest first, capped at ' + MAX_RELEASES);

// Sanitizing.
const dirty = sanitizeReleases({ releases: [
  { tag: 'cortex-v1.0.5', items: [{ kind: 'new', text: 'plain' }] },
  { tag: 'x', items: [{ kind: 'new', text: 'bad tag' }] },
  { tag: '1.0.6', items: [{ kind: 'bogus', text: 'bad kind' }] },
  { tag: '1.0.7', items: [{ kind: 'fixed', text: { vi: 'no english' } }] },
  { tag: '1.0.8', items: 'nope' },
] });
assert.deepEqual(dirty.map((r) => r.tag), ['1.0.5']);
assert.deepEqual(sanitizeReleases(null), []);
ok('malformed entries are dropped, never thrown');

// The notes that ship in the app.
const shipped = sanitizeReleases(notesFile);
assert.equal(shipped.length, (notesFile as { releases: unknown[] }).releases.length, 'every shipped entry is valid');
for (const release of shipped) {
  for (const item of release.items) {
    assert.equal(typeof item.text, 'object', `${release.tag}: localize every item`);
    for (const locale of ['en', 'fr']) assert.ok((item.text as Record<string, string>)[locale], `${release.tag}: missing ${locale}`);
  }
}
assert.equal(new Set(shipped.map((r) => r.tag)).size, shipped.length, 'unique tags');
ok(`release-notes.json: ${shipped.length} release(s), en/fr complete`);

// State file lifecycle through whatsNewForBuild.
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'whats-new-'));
const file = path.join(dir, 'sub', 'whats-new.json');
try {
  let result = whatsNewForBuild('1.0.215', { file, releases: all });
  assert.deepEqual(result.releases, []);
  assert.equal(readLastSeenTag(file), '1.0.215', 'first launch records silently');
  result = whatsNewForBuild('1.0.216', { file, releases: all, updateRunning: true });
  assert.equal(result.deferred, true, 'deferred while the installer runs');
  assert.equal(readLastSeenTag(file), '1.0.215', 'deferral does not consume the notes');
  result = whatsNewForBuild('1.0.216', { file, releases: all });
  assert.deepEqual(result.releases.map((r) => r.tag), ['1.0.216']);
  assert.equal(readLastSeenTag(file), '1.0.215', 'showing does not consume the notes (a crash must not lose them)');
  writeLastSeenTag('1.0.216', file);
  result = whatsNewForBuild('1.0.216', { file, releases: all });
  assert.deepEqual(result.releases, [], 'shown exactly once');
  fs.writeFileSync(file, '{broken');
  assert.equal(whatsNewForBuild('1.0.216', { file, releases: all }).releases.length, 0, 'corrupt state behaves like first launch');
  assert.equal(fs.readdirSync(path.dirname(file)).filter((f) => f.endsWith('.tmp')).length, 0, 'no temp files left');
  ok('state: first launch silent, deferred during install, shown until dismissed, corrupt file safe');
} finally {
  fs.rmSync(dir, { recursive: true, force: true });
}

// Copy text: same grouping as the dialog, plain bullets, newest-first headings only for several releases.
const labels = { new: 'New', improved: 'Improved', fixed: 'Fixed' };
const one: ReleaseNote = { tag: '1.0.216', items: [
  { kind: 'fixed', text: { en: 'f1' } }, { kind: 'new', text: { en: 'n1', vi: 'm1' } }, { kind: 'new', text: 'n2' },
] };
const base = { locale: 'en', heading: "What's new in v1.0.216", kindLabels: labels, versionLabel: (tag: string) => `v${tag}` };
assert.equal(releaseNotesToText({ ...base, releases: [one] }), "What's new in v1.0.216\n\nNew\n- n1\n- n2\n\nFixed\n- f1\n");
assert.ok(releaseNotesToText({ ...base, locale: 'vi-VN', releases: [one] }).includes('- m1'), 'locale falls back vi-VN -> vi');
assert.ok(releaseNotesToText({ ...base, releases: [one, note('1.0.215')] }).includes('\nv1.0.216\n'), 'version headings when several releases');
ok('copy text: grouped bullets, locale fallback, version headings');

// Messages parity + wiring.
const messages = Object.fromEntries(['en', 'vi', 'fr'].map((l) => [l, JSON.parse(fs.readFileSync(`messages/${l}.json`, 'utf8')).whatsNew]));
const keys = (o: Record<string, unknown>, p = ''): string[] => Object.entries(o).flatMap(([k, v]) => (v && typeof v === 'object' ? keys(v as Record<string, unknown>, `${p}${k}.`) : [`${p}${k}`])).sort();
assert.deepEqual(keys(messages.vi), keys(messages.en));
assert.deepEqual(keys(messages.fr), keys(messages.en));
for (const f of ['WhatsNewPopup.tsx', 'useWhatsNew.ts', 'whats-new.module.css']) {
  assert.ok(fs.readFileSync(`components/whats-new/${f}`, 'utf8').split('\n').length <= 300, `${f} <= 300 lines`);
}
assert.equal(fs.readFileSync('components/session-workspace/ModalsContainer.tsx', 'utf8').split('<WhatsNewPopup />').length - 1, 1, 'mounted exactly once');
ok('i18n en/vi/fr parity, files within budget, mounted once');
console.log('release notes verification passed');
