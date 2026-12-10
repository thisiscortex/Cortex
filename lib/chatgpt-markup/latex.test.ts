// @ts-expect-error Bun supplies this module only to the fixture runner.
import { describe, expect, test } from 'bun:test';
import { compileLatex, restrictionRange } from './latex';

describe('graph expressions', () => {
  test('the LaTeX a plot uses evaluates', () => {
    const cases: [string, number, number][] = [
      ['4.905x', 2, 9.81], ['x^2-2x+1', 3, 4], ['\\frac{1}{x}', 4, .25], ['\\sqrt{x}', 9, 3], ['\\sqrt[3]{x}', -8, -2],
      ['2\\sin(\\pi x)', .5, 2], ['\\left|x-3\\right|', 1, 2], ['e^{-x}', 0, 1], ['-x^{2}', 3, -9], ['\\sin^2(x)+\\cos^2(x)', 1.3, 1], ['(x+1)(x-1)', 3, 8],
    ];
    for (const [latex, x, y] of cases) expect(Math.abs(compileLatex(latex)!(x) - y)).toBeLessThan(1e-9);
  });
  test('anything else is refused', () => {
    for (const latex of ['t+1', 'x=', '\\int x', 'alert(1)', 'constructor', '\\constructor{x}', '(((', '', '('.repeat(200) + 'x']) expect(compileLatex(latex)).toBeNull();
  });
  test('restrictions bound x', () => {
    expect(restrictionRange(['0\\le x\\le0.13'])).toEqual([0, .13]);
    expect(restrictionRange(['x>1', 'x<\\pi'])).toEqual([1, Math.PI]);
  });
});
