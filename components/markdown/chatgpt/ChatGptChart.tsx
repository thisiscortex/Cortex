import { ticks } from './ChatGptGraph';

type Row = Record<string, unknown>;
const row = (value: unknown): Row => value && typeof value === 'object' && !Array.isArray(value) ? value as Row : {};
const line = (value: unknown) => typeof value === 'string' || typeof value === 'number' ? String(value) : '';

/** Axis ticks as ChatGPT draws them: large numbers shorten to `26.5K`. */
export const tick = (value: number) => Math.abs(value) >= 10000 ? new Intl.NumberFormat('en', { notation: 'compact', maximumFractionDigits: 1 }).format(value) : String(value);

const WIDTH = 560;
const HEIGHT = 300;
const LEFT = 52;
const BOTTOM = 28;
const color = (index: number) => `var(--gpt-series-${index + 1})`;

export function chartModel(content: unknown) {
  const data = row(content);
  const xKey = line(data.xKey);
  const series = (Array.isArray(data.series) ? data.series.slice(0, 8) : []).map(row).filter(item => line(item.dataKey))
    .map(item => ({ key: line(item.dataKey), label: line(item.label) || line(item.dataKey), suffix: line(item.valueSuffix), prefix: line(item.valuePrefix) }));
  const rows = (Array.isArray(data.data) ? data.data.slice(0, 200) : []).map(row).map(item => ({
    x: line(item[xKey]),
    values: series.map(entry => typeof item[entry.key] === 'number' && Number.isFinite(item[entry.key]) ? item[entry.key] as number : null),
  }));
  const values = rows.flatMap(item => item.values).filter((value): value is number => value !== null);
  const kind = data.chartType === 'line' || data.chartType === 'area' || data.chartType === 'bar' ? data.chartType : '';
  const meta = row(data.meta);
  const bound = (value: unknown, fallback: number) => typeof value === 'number' && Number.isFinite(value) ? value : fallback;
  // Lines and areas follow their data like ChatGPT does; bars always start at zero.
  const follow = (kind === 'line' || kind === 'area') && values.length > 1 && Math.min(...values) > 0;
  const span = follow ? Math.max(...values) - Math.min(...values) : 0;
  const step = span > 0 ? 10 ** Math.floor(Math.log10(span / 3)) * ([1, 2, 5, 10].find(unit => span / 3 <= unit * 10 ** Math.floor(Math.log10(span / 3))) || 10) : 0;
  const low = bound(data.yAxisMin, step ? Math.floor((Math.min(...values) - span * .08) / step) * step : Math.min(0, ...values));
  let high = bound(data.yAxisMax, step ? Math.ceil((Math.max(...values) + span * .08) / step) * step : Math.max(0, ...values));
  if (!(high > low)) high = low + 1;
  return { kind, series, rows, low, high, title: line(meta.title), description: line(meta.description), horizontal: kind === 'bar' && data.layout === 'vertical' };
}

/** `<Chart content={…}>`: ChatGPT's line, area and grouped bar charts. */
export default function ChatGptChart({ content }: { content: unknown }) {
  const { kind, series, rows, low, high, title, description, horizontal } = chartModel(content);
  if (!series.length || !rows.length) return title ? <p className="cortex-gpt-caption">{title}</p> : null;
  const format = (value: number | null, index: number) => value === null ? '—' : `${series[index].prefix}${value}${series[index].suffix}`;
  const plot = WIDTH - LEFT - 8;
  const slot = plot / rows.length;
  const center = (at: number) => LEFT + slot * (at + .5);
  const py = (value: number) => 8 + (high - Math.min(high, Math.max(low, value))) / (high - low) * (HEIGHT - 8 - BOTTOM);
  const every = Math.ceil(rows.length / 8);
  const bar = Math.min(32, (slot * .7) / series.length);

  return <span className="cortex-gpt-graph">
    {title ? <strong>{title}</strong> : null}
    {description ? <small>{description}</small> : null}
    {/* Chart types Cortex cannot draw keep their numbers in the table below. */}
    {horizontal ? <svg viewBox={`0 0 ${WIDTH} ${rows.length * 36 + 34}`} role="img" aria-label={title || series.map(item => item.label).join(', ')}>
      <g fill="currentColor" fontSize="11">
        {ticks(0, high).map(value => <g key={value}>
          <line x1={92 + (WIDTH - 100) * value / high} x2={92 + (WIDTH - 100) * value / high} y1={22} y2={rows.length * 36 + 22} stroke="currentColor" opacity=".12" />
          <text x={92 + (WIDTH - 100) * value / high} y={14} textAnchor="middle" opacity=".65">{`${series[0].prefix}${tick(value)}${series[0].suffix}`}</text>
        </g>)}
        {rows.map((item, at) => <g key={at}>
          <text x={84} y={22 + at * 36 + 22} textAnchor="end" opacity=".75">{item.x}</text>
          {series.map((entry, index) => item.values[index] === null ? null : <rect key={entry.key} x={92} y={22 + at * 36 + 6 + index * (24 / series.length)} height={Math.max(4, 24 / series.length - 2)} rx="4" fill={color(index)}
            width={Math.max(1, (WIDTH - 100) * Math.max(0, item.values[index]!) / high)}><title>{`${item.x} · ${entry.label}: ${format(item.values[index], index)}`}</title></rect>)}
        </g>)}
      </g>
    </svg> : kind ? <svg viewBox={`0 0 ${WIDTH} ${HEIGHT}`} role="img" aria-label={title || series.map(item => item.label).join(', ')}>
      <g fill="currentColor" fontSize="11">
        {ticks(low, high).map(value => <g key={value}>
          <line x1={LEFT} x2={WIDTH - 8} y1={py(value)} y2={py(value)} stroke="currentColor" opacity=".12" />
          <text x={LEFT - 6} y={py(value) + 4} textAnchor="end" opacity=".65">{`${series[0].prefix}${tick(value)}${series[0].suffix}`}</text>
        </g>)}
        {rows.map((item, at) => at % every ? null : <text key={at} x={center(at)} y={HEIGHT - 8} textAnchor="middle" opacity=".65">{item.x}</text>)}
      </g>
      {series.map((entry, index) => kind === 'bar'
        ? <g key={entry.key} fill={color(index)}>
          {rows.map((item, at) => {
            const value = item.values[index];
            if (value === null) return null;
            const base = py(Math.max(low, Math.min(0, high)));
            const x = center(at) - (bar * series.length) / 2 + bar * index;
            return <rect key={at} x={x + 1} y={Math.min(base, py(value))} width={Math.max(1, bar - 2)} height={Math.abs(base - py(value))} rx="3">
              <title>{`${item.x} · ${entry.label}: ${format(value, index)}`}</title>
            </rect>;
          })}
        </g>
        : <g key={entry.key}>
          {(() => {
            const points = rows.flatMap((item, at) => item.values[index] === null ? [] : [`${center(at).toFixed(1)} ${py(item.values[index]!).toFixed(1)}`]);
            return points.length ? <>
              {kind === 'area' ? <path d={`M${points[0].split(' ')[0]} ${py(low)}L${points.join('L')}L${points[points.length - 1].split(' ')[0]} ${py(low)}Z`} fill={color(index)} opacity=".16" /> : null}
              <path d={`M${points.join('L')}`} fill="none" stroke={color(index)} strokeWidth="2" strokeLinejoin="round" />
            </> : null;
          })()}
          {rows.map((item, at) => item.values[index] === null ? null : <circle key={at} cx={center(at)} cy={py(item.values[index]!)} r="4" fill={color(index)}>
            <title>{`${item.x} · ${entry.label}: ${format(item.values[index], index)}`}</title>
          </circle>)}
        </g>)}
    </svg> : null}
    {series.length > 1 ? <span className="cortex-gpt-legend">
      {series.map((entry, index) => <span key={entry.key}><i style={{ background: color(index) }} />{entry.label}</span>)}
    </span> : null}
    <details open={!kind}>
      <summary aria-label={title}>⋯</summary>
      <table>
        <thead><tr><th />{series.map(entry => <th key={entry.key}>{entry.label}</th>)}</tr></thead>
        <tbody>{rows.map((item, at) => <tr key={at}><td>{item.x}</td>{item.values.map((value, index) => <td key={index}>{format(value, index)}</td>)}</tr>)}</tbody>
      </table>
    </details>
  </span>;
}
