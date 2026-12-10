// @ts-expect-error bun:test has no types in this project
import { describe, expect, test } from 'bun:test';
import { callScript } from './script';
import scorers from './clinical-scorers.json';

const SOURCES = scorers as Record<string, string>;

describe('scoring scripts', () => {
  test('runs statements, branches and returns', () => {
    const source = 'const f = (v) => { const n = Number(v.a) * 2; if (n > 5) { return { big: true, n }; } else if (n === 4) return { n }; return { n: -1 }; };';
    expect(callScript(source, 'f', [{ a: '4' }])).toEqual({ big: true, n: 8 });
    expect(callScript(source, 'f', [{ a: '2' }])).toEqual({ n: 4 });
    expect(callScript(source, 'f', [{ a: '1' }])).toEqual({ n: -1 });
  });
  test('refuses what it does not understand', () => {
    expect(callScript('const f = (v) => { while (true) {} };', 'f', [{}])).toBeNull();
    expect(callScript('const f = (v) => { return v.constructor; };', 'f', [{}])).toBeNull();
  });
  test('every calculator scores an empty and an all-zero form without failing', () => {
    expect(Object.keys(SOURCES).length).toBe(47);
    for (const [name, source] of Object.entries(SOURCES)) {
      const keys = [...new Set([...source.matchAll(/values\.(\w+)/g)].map(match => match[1]))];
      for (const fill of ['', '0']) {
        const result = callScript(source, 'scoreClinical', [Object.fromEntries(keys.map(key => [key, fill]))]) as { displayScore?: string } | null;
        expect([name, fill, typeof result?.displayScore]).toEqual([name, fill, 'string']);
      }
    }
  });
});
