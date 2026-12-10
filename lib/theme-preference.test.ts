import assert from 'node:assert/strict';
import { afterEach, describe, test } from 'node:test';
import { readThemePreference, themeInitSnippet, writeThemePreference } from './theme-preference';

const globals = globalThis as unknown as Record<string, unknown>;

function install(cookie: string, stored: string | null) {
  const classes = new Set<string>();
  const items = new Map<string, string>(stored === null ? [] : [['cortex.theme', stored]]);
  const doc = { cookie, documentElement: { classList: { add: (name: string) => classes.add(name) } } };
  globals.document = doc;
  globals.localStorage = {
    getItem: (key: string) => items.get(key) ?? null,
    setItem: (key: string, value: string) => { items.set(key, value); },
  };
  return { doc, classes, items };
}

afterEach(() => {
  delete globals.document;
  delete globals.localStorage;
});

describe('theme preference', () => {
  const cases: Array<[string, string, string | null, 'dark' | 'light' | null]> = [
    ['nothing saved', '', null, null],
    ['cookie survives an origin with empty storage', 'cortex.theme=light', null, 'light'],
    ['cookie beats a stale origin copy', 'cortex.theme=dark', 'light', 'dark'],
    ['cookie found among others', 'a=1; cortex.theme=light; b=2', 'dark', 'light'],
    ['storage migrates when there is no cookie', 'a=1', 'light', 'light'],
    ['similar cookie name is ignored', 'xcortex.theme=light', null, null],
    ['invalid values are ignored', 'cortex.theme=blue', 'blue', null],
  ];

  for (const [name, cookie, stored, expected] of cases) {
    test(`${name}: reader and pre-paint snippet agree`, () => {
      const { classes } = install(cookie, stored);
      assert.equal(readThemePreference(), expected);
      new Function(themeInitSnippet)();
      assert.equal(classes.has('theme-light'), expected === 'light');
    });
  }

  test('a write reaches both stores', () => {
    const { doc, items } = install('', null);
    writeThemePreference('light');
    assert.ok(doc.cookie.startsWith('cortex.theme=light; path=/; max-age='));
    assert.equal(items.get('cortex.theme'), 'light');
  });

  test('blocked storage does not throw', () => {
    install('', null);
    globals.localStorage = {
      getItem: () => { throw new Error('blocked'); },
      setItem: () => { throw new Error('blocked'); },
    };
    assert.equal(readThemePreference(), null);
    assert.doesNotThrow(() => writeThemePreference('dark'));
  });
});
