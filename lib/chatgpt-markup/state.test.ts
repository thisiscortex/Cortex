// @ts-expect-error bun:test has no types in this project
import { describe, expect, test } from 'bun:test';
import { initialValues, renderProgram, runHandler } from './state';

const CODE = `{@body const [usd,setUsd]=DIL.useState("100")}
{@body const [on,setOn]=DIL.useState(false)}
<card>
  <input value={usd} onChange={setUsd}/>
  <title>{(Number(usd)*25979).toLocaleString("en-US")}</title>
  <button onClick={()=>setOn(!on)}>{on ? "Yes" : "No"}</button>
</card>`;

describe('state programs', () => {
  test('initial values and first render', () => {
    const values = initialValues(CODE)!;
    expect(values).toEqual({ usd: '100', on: false });
    const markup = renderProgram(CODE, values)!;
    expect(markup).toContain('value="100"');
    expect(markup).toContain('2,597,900');
    expect(markup).toContain('>No<');
    expect(markup).toContain('onChange={setUsd}');
  });
  test('handlers change state and the program re-renders', () => {
    const first = initialValues(CODE)!;
    const typed = runHandler('setUsd', '250', first, CODE);
    expect(typed.usd).toBe('250');
    expect(renderProgram(CODE, typed)).toContain('6,494,750');
    expect(runHandler('()=>setOn(!on)', undefined, first, CODE).on).toBe(true);
    expect(runHandler('(v)=>setUsd(p=>p+v)', '7', first, CODE).usd).toBe('1007');
  });
  test('unsafe or unknown handlers leave state alone', () => {
    const first = initialValues(CODE)!;
    expect(runHandler('()=>fetch("x")', undefined, first, CODE)).toBe(first);
    expect(runHandler('()=>setUsd(constructor)', undefined, first, CODE)).toBe(first);
  });
  test('a program the interpreter cannot run is refused, not guessed', () => {
    const odd = '{@body const [a,setA]=DIL.useState(0)}\n<text>{window.open(a)}</text>';
    expect(renderProgram(odd, { a: 0 })).toBeNull();
  });
});

describe('projected programs', () => {
  test('a program already turned into a tag is not read as reply code again', async () => {
    const { hideTemplates } = await import('./template');
    const once = hideTemplates('Before\n\n{@body const [n,setN]=DIL.useState(1)}\n<box><slider value={n} onChange={setN}/></box>\n\nAfter');
    expect(hideTemplates(once)).toBe(once);
    expect(hideTemplates(`${once}\n\n{@body const [m,setM]=DIL.useState(2)}\n<box><slider value={m} onChange={setM}/></box>`).match(/<CortexProgram /g)).toHaveLength(2);
  });
});

describe('loops with handlers', () => {
  test('each row keeps its own index while state stays live', () => {
    const code = '{@body const items=["a","b","c"]}\n{@body const [checked,setChecked]=DIL.useState([])}\n<card>{#each items as item,i}<checkbox checked={checked.includes(i)} onChange={v=>setChecked(old=>v?[...old,i]:old.filter(j=>j!==i))}>{item}</checkbox>{/each}{#if checked.length===2}<text>Hai món</text>{:else if checked.length===3}<text>Enough</text>{:else}<text>Not yet</text>{/if}</card>';
    let values = initialValues(code)!;
    const first = renderProgram(code, values)!;
    expect(first).toContain('>a</checkbox>');
    expect(first).toContain('Not yet');
    const handlers = [...first.matchAll(/onChange=\{(\(\(i\)=>.*?\)\)\(\d\))\}/g)].map(match => match[1]);
    expect(handlers).toHaveLength(3);
    values = runHandler(handlers[1], true, values, code);
    values = runHandler(handlers[2], true, values, code);
    expect(values.checked).toEqual([1, 2]);
    const next = renderProgram(code, values)!;
    expect(next).toContain('Hai món');
    expect(next.match(/checked=\{true\}/g)).toHaveLength(2);
    expect(renderProgram(code, runHandler(handlers[0], true, values, code))).toContain('Enough');
    expect(runHandler(handlers[1], false, values, code).checked).toEqual([2]);
  });
});

describe('spread', () => {
  test('lists and objects spread, anything else is refused', async () => {
    const { evaluate } = await import('./expression');
    expect(evaluate('[...a, 3]', { a: [1, 2] })).toEqual([1, 2, 3]);
    expect(evaluate('{...o, y: 2}', { o: { x: 1 } })).toEqual({ x: 1, y: 2 });
    expect(() => evaluate('[...n]', { n: 5 })).toThrow();
    expect(Object.keys(evaluate('{...o}', JSON.parse('{"o":{"__proto__":{"p":1},"q":1}}')) as object)).toEqual(['q']);
  });
  test('a handler written as a block runs every call in it', () => {
    const code = '{@body const [a,setA]=DIL.useState("")}\n{@body const [b,setB]=DIL.useState(true)}\n<input value={a} onChange={v=>{setA(v);setB(false)}}/>';
    expect(runHandler('v=>{setA(v);setB(false)}', 'ai', initialValues(code)!, code)).toEqual({ a: 'ai', b: false });
  });
  test('names with accents work as object keys', () => {
    const code = '{@body const [w,setW]=DIL.useState("café")}\n<text>{({hôtel:"Hotel",café:"Coffee"})[w]}</text>';
    expect(renderProgram(code, initialValues(code)!)).toContain('Coffee');
  });

  test('two values side by side in a loop both resolve', () => {
    const code = '{@body const [v,setV]=DIL.useState("b")}\n{#each ["a","b"] as p}\n<text>{p}{v===p?" ✓":""}</text>\n{/each}';
    const out = renderProgram(code, initialValues(code)!)!;
    expect(out).toContain('<text>b ✓</text>');
    expect(out).toContain('<text>a</text>');
  });
});
