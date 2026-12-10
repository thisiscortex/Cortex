import { compileLatex, restrictionRange } from '@/lib/chatgpt-markup/latex';

const WIDTH = 560;
const HEIGHT = 340;
const PAD = 38;
const COLORS = [1, 2, 3, 4, 5].map(slot => `var(--gpt-series-${slot})`);

type Expression = { latex: string; restrictions: string[] };
type Series = { latex: string; points: [number, number][]; vertical?: number };

export function ticks(low: number, high: number): number[] {
  const raw = (high - low) / 6;
  const unit = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 5, 10].map(factor => factor * unit).find(value => value >= raw)!;
  const result: number[] = [];
  for (let value = Math.ceil(low / step) * step; value <= high + step / 1e6; value += step) result.push(Number(value.toPrecision(10)));
  return result;
}

/** The sampled curves and the window that shows them. */
export function plotModel(data: unknown) {
  const record = (data && typeof data === 'object' ? data : {}) as { expressions?: unknown; points?: unknown };
  const expressions: Expression[] = (Array.isArray(record.expressions) ? record.expressions.slice(0, 5) : []).flatMap(item => {
    const latex = typeof item === 'string' ? item : item?.latex;
    return typeof latex === 'string' && latex.length < 400
      ? [{ latex, restrictions: Array.isArray(item?.restrictions) ? item.restrictions.filter((value: unknown) => typeof value === 'string') : [] }] : [];
  });
  const marks = (Array.isArray(record.points) ? record.points.slice(0, 200) : []).flatMap((point): [number, number][] => {
    const [x, y] = Array.isArray(point) ? point : [point?.x, point?.y];
    return Number.isFinite(x) && Number.isFinite(y) ? [[x, y]] : [];
  });
  const ranges = expressions.map(item => restrictionRange(item.restrictions));
  const known = [...marks.map(point => point[0]), ...ranges.flat().filter(Number.isFinite)];
  let [left, right] = known.length > 1 ? [Math.min(...known), Math.max(...known)] : [-10, 10];
  if (left === right) [left, right] = [left - 1, right + 1];
  const margin = (right - left) * .06;
  [left, right] = [left - margin, right + margin];

  const series: Series[] = expressions.map((item, index) => {
    const vertical = /^\s*x\s*=(.*)$/.exec(item.latex);
    if (vertical) {
      const value = compileLatex(vertical[1])?.(0);
      return { latex: item.latex, points: [], vertical: Number.isFinite(value) ? value : undefined };
    }
    const fn = compileLatex(item.latex.replace(/^\s*(?:y|[a-z]\s*(?:\\left)?\(\s*x\s*(?:\\right)?\))\s*=/, ''));
    const [from, to] = [Math.max(left, ranges[index][0]), Math.min(right, ranges[index][1])];
    const points: [number, number][] = fn && to > from
      ? Array.from({ length: 241 }, (_, step) => { const x = from + (to - from) * step / 240; return [x, fn(x)] as [number, number]; }) : [];
    return { latex: item.latex, points };
  });

  const values = [...series.flatMap(item => item.points.map(point => point[1])), ...marks.map(point => point[1])].filter(Number.isFinite).sort((a, b) => a - b);
  let [bottom, top] = values.length ? [values[0], values[values.length - 1]] : [-10, 10];
  // An asymptote would flatten everything else; frame the bulk of the curve instead.
  const typical = values.length > 20 ? values[Math.floor(values.length * .95)] - values[Math.floor(values.length * .05)] : 0;
  if (typical && top - bottom > typical * 8) [bottom, top] = [values[Math.floor(values.length * .05)] - typical, values[Math.floor(values.length * .95)] + typical];
  if (bottom === top) [bottom, top] = [bottom - 1, top + 1];
  const room = (top - bottom) * .08;
  return { series, marks, left, right, bottom: bottom - room, top: top + room };
}

/** ChatGPT's function graph, drawn still: grid, axes, curves and data points. */
export default function ChatGptGraph({ data }: { data: unknown }) {
  const { series, marks, left, right, bottom, top } = plotModel(data);
  if (!series.length && !marks.length) return null;
  const px = (x: number) => PAD + (x - left) / (right - left) * (WIDTH - PAD - 10);
  const py = (y: number) => 10 + (top - y) / (top - bottom) * (HEIGHT - 10 - PAD);
  const path = (points: [number, number][]) => {
    let drawing = false;
    return points.map(([x, y]) => {
      const visible = Number.isFinite(y) && y >= bottom - (top - bottom) && y <= top + (top - bottom);
      if (!visible) { drawing = false; return ''; }
      const command = `${drawing ? 'L' : 'M'}${px(x).toFixed(1)} ${py(y).toFixed(1)}`;
      drawing = true;
      return command;
    }).join('');
  };
  const axis = { x: Math.min(Math.max(0, left), right), y: Math.min(Math.max(0, bottom), top) };
  return <span className="cortex-gpt-graph">
    <svg viewBox={`0 0 ${WIDTH} ${HEIGHT}`} role="img" aria-label={series.map(item => item.latex).join(', ')}>
      <g stroke="currentColor" opacity=".14">
        {ticks(left, right).map(x => <line key={`x${x}`} x1={px(x)} x2={px(x)} y1={10} y2={HEIGHT - PAD} />)}
        {ticks(bottom, top).map(y => <line key={`y${y}`} y1={py(y)} y2={py(y)} x1={PAD} x2={WIDTH - 10} />)}
      </g>
      <g stroke="currentColor" opacity=".55">
        <line x1={px(axis.x)} x2={px(axis.x)} y1={10} y2={HEIGHT - PAD} />
        <line y1={py(axis.y)} y2={py(axis.y)} x1={PAD} x2={WIDTH - 10} />
      </g>
      <g fill="currentColor" fontSize="11" opacity=".7">
        {ticks(left, right).map(x => <text key={`x${x}`} x={px(x)} y={HEIGHT - PAD + 15} textAnchor="middle">{x}</text>)}
        {ticks(bottom, top).map(y => <text key={`y${y}`} x={PAD - 5} y={py(y) + 4} textAnchor="end">{y}</text>)}
      </g>
      <svg x={PAD} y={10} width={WIDTH - PAD - 10} height={HEIGHT - 10 - PAD} viewBox={`${PAD} 10 ${WIDTH - PAD - 10} ${HEIGHT - 10 - PAD}`}>
        {series.map((item, index) => item.vertical === undefined
          ? <path key={index} d={path(item.points)} fill="none" stroke={COLORS[index]} strokeWidth="2" />
          : <line key={index} x1={px(item.vertical)} x2={px(item.vertical)} y1={10} y2={HEIGHT - PAD} stroke={COLORS[index]} strokeWidth="2" />)}
        {marks.map(([x, y], index) => <circle key={index} cx={px(x)} cy={py(y)} r="3.5" fill={COLORS[1]} />)}
      </svg>
    </svg>
    {series.map((item, index) => <code key={index} style={{ color: COLORS[index] }}>{item.latex}</code>)}
  </span>;
}
