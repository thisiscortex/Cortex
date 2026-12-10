// @ts-expect-error Bun supplies this module only to the fixture runner.
import { describe, expect, test } from 'bun:test';
import { hideTemplates } from './template';

describe('ChatGPT programmed sections', () => {
  const reply = `## Static

<box><text>147 kcal</text></box>

{@body const [chao,setChao] = DIL.useState(30)}
{@body const items = [{name:"a"}]}
<box>
  {#each items as v}
    <slider value={chao} onChange={setChao}/>
  {/each}
</box>

<box><title>{chao} g</title></box>

Conclusion.`;
  test('program regions collapse to one live program; static content stays', () => {
    const shown = hideTemplates(reply);
    expect(shown.match(/<CortexProgram /g)).toHaveLength(1);
    for (const kept of ['## Static', '147 kcal', 'Conclusion.']) expect(shown).toContain(kept);
    expect(shown.replace(/<CortexProgram [^\n]*/, '')).not.toMatch(/@body|#each|slider|\{chao\}/);
  });
  test('a region the interpreter cannot run becomes one notice', () => {
    const shown = hideTemplates('{@body const [n,setN]=DIL.useState(1)}\n<box><text>{window.open(n)}</text></box>\n\nAfter.');
    expect(shown.match(/<CortexInteractive \/>/g)).toHaveLength(1);
    expect(shown).toContain('After.');
  });
  test('ordinary replies and quoted code are untouched', () => {
    for (const text of ['Use $\\frac{a}{b}$ and <box>x</box>', '```svelte\n{#each a as b}{b}{/each}\n```', 'Write `{#if x}` for conditions']) expect(hideTemplates(text)).toBe(text);
  });
  test('a state name inside quoted text does not hide a static element', () => {
    const text = '{@body const [room, setRoom] = DIL.useState(1)}\n\n<box><AsyncImage image={{"src":"a","title":"room with a view"}}/></box>';
    expect(hideTemplates(text)).toContain('<AsyncImage');
  });
  test('a table whose loop cannot run is hidden whole', () => {
    const shown = hideTemplates('{@body const [rows, setRows] = DIL.useState([[1]])}\n<table><table-row>{#each rows as r}<table-cell>{window.x(r)}</table-cell>{/each}</table-row></table>\n\nAfter.');
    expect(shown).not.toMatch(/<table|table-row/);
    expect(shown).toContain('After.');
  });

  test('values that point into an earlier turn are dropped, not printed', () => {
    const out = hideTemplates('<Entity value={turn299845business2.name}/>\n<caption>{turn299845business2.address}</caption>');
    expect(out).not.toContain('turn299845');
    expect(out).toContain('value=""');
  });
});
