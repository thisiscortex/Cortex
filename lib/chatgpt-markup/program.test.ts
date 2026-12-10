// @ts-expect-error Bun supplies this module only to the fixture runner.
import { describe, expect, test } from 'bun:test';
import { evaluate } from './expression';
import { expandStatic } from './program';
import { hideTemplates } from './template';

describe('expression interpreter', () => {
  test('arithmetic, members, templates, arrows and pure methods', () => {
    expect(evaluate('p[1]-14', { p: [1, 20] })).toBe(6);
    expect(evaluate('`M${p[0]} ${p[1]}`', { p: [3, 4] })).toBe('M3 4');
    expect(evaluate('i===0?"medium":"normal"', { i: 0 })).toBe('medium');
    expect(evaluate('rows.reduce((a,b)=>a+b.v,0)', { rows: [{ v: 2 }, { v: 5 }] })).toBe(7);
    expect(evaluate('Math.round(x/3).toFixed(1)', { x: 10 })).toBe('3.0');
    expect(evaluate('(1500000).toLocaleString("en-US")', {})).toBe('1,500,000');
  });
  test('nothing reaches code, the prototype chain or the network', () => {
    for (const bad of ['constructor', 'a.constructor', 'a.__proto__', 'process', 'fetch("x")', 'a.constructor.constructor("return 1")()', 'globalThis', 'import("x")', 'new Date()']) {
      expect(() => evaluate(bad, { a: {} })).toThrow();
    }
    expect(() => evaluate('a.toString.call(1)', { a: 1 })).toThrow();
  });
});

describe('static programs', () => {
  test('constants, loops over data, conditions and attribute values expand to markup', () => {
    const out = expandStatic([
      '{@body const rows = [["05:00","Arrive"],["07:00","Eat"]]}',
      '<table>{#each rows as r,i}<table-row><table-cell weight={i===0?"medium":"normal"}>{r[0]}</table-cell><table-cell>{r[1]}</table-cell></table-row>{/each}</table>',
      '{#if rows.length > 1}Many{:else}Few{/if}',
    ].join('\n'));
    expect(out).toContain('<table-cell weight="medium">05:00</table-cell>');
    expect(out).toContain('<table-cell weight="normal">07:00</table-cell>');
    expect(out).toContain('Many');
    expect(out).not.toMatch(/@body|#each|#if|\{r\[/);
  });
  test('state and handlers become a live program', () => {
    const shown = hideTemplates('{@body const [n,setN]=DIL.useState(1)}\n<box><slider value={n} onChange={setN}/></box>\n\nAfter.');
    expect(shown).toContain('<CortexProgram ');
    expect(shown).toContain('After.');
  });
  test('unknown names and code in fences are not run', () => {
    const fenced = '```\n{#each a as b}{b}{/each}\n```';
    expect(expandStatic(fenced)).toBe(fenced);
    const unknown = '{#each secret as b}x{/each}';
    expect(expandStatic(unknown)).toBe(unknown);
  });
  test('a loop inside a table now draws its rows instead of hiding the table', () => {
    const shown = hideTemplates('{@body const rows = [[1],[2]]}\n<table><table-row>{#each rows as r}<table-cell>{r[0]}</table-cell>{/each}</table-row></table>');
    expect(shown).toContain('<table-cell>1</table-cell>');
    expect(shown).not.toContain('CortexInteractive');
  });
  test('a link-only button does not turn its card into a program', () => {
    const shown = hideTemplates('{@body const [n, setN] = DIL.useState(1)}\n<card><text>Static</text><button onClick={()=>GenUI.openUrl("https://example.com/")}>Open</button></card>');
    expect(shown).toContain('<card><text>Static</text>');
    expect(shown).not.toContain('CortexInteractive');
    expect(shown).not.toContain('CortexProgram');
  });
});
