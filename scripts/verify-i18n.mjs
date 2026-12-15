import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createTranslator } from 'next-intl';

function* entries(messages, prefix = '') {
  for (const [key, value] of Object.entries(messages)) {
    const path = prefix + key;
    if (typeof value === 'string') yield [path, value];
    else yield* entries(value, path + '.');
  }
}

// Generate example inputs only. next-intl does the parsing and formatting.
function samples(message, count) {
  const values = {};
  for (const [, name, kind] of message.matchAll(/\{\s*([\w-]+)\s*(?:,\s*(\w+))?/g)) {
    values[name] = kind === 'select' ? 'other' : count;
  }
  for (const [, name] of message.matchAll(/<([\w-]+)>/g)) {
    values[name] = chunks => chunks;
  }
  return values;
}

const failures = [];
let english;
for (const locale of ['en', 'vi', 'fr']) {
  const messages = JSON.parse(readFileSync(new URL(`../messages/${locale}.json`, import.meta.url), 'utf8'));
  const catalog = new Map(entries(messages));
  english ??= catalog;
  const t = createTranslator({ locale, messages, timeZone: 'UTC', onError(error) { throw error; } });
  for (const key of english.keys()) {
    if (!catalog.has(key)) failures.push(`${locale} missing ${key}`);
  }
  for (const [key, message] of catalog) {
    try {
      const source = english.get(key) ?? message;
      for (const count of source.includes('plural') ? [0, 1, 2] : [2]) {
        t.rich(key, samples(source, count));
      }
      if (key === 'cortexBuilderMiniApp.syncReplaceHint') {
        assert.ok(t(key).includes(locale === 'vi' ? 'builder-backup/<ngày>' : 'builder-backup/<date>'));
      }
    } catch (error) {
      failures.push(`${locale} ${key} — ${error.message}`);
    }
  }
  console.log(`${locale} · ${catalog.size} messages checked`);
}
assert.equal(failures.length, 0, failures.join('\n'));
