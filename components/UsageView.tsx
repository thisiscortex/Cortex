'use client';

import { useCallback, useEffect, useMemo, useRef, useState, type MouseEvent } from 'react';
import { useTranslations } from 'next-intl';
import {
  ArrowDown,
  ArrowUp,
  BarChart3,
  Circle,
  Flame,
  LineChart,
  RefreshCw,
  X,
} from 'lucide-react';
import QuotaStrip from './usage/QuotaStrip';
import { useUsageData } from './usage/useUsageData';
import { AppOverlay } from './NativeViewOcclusion';
import FixableErrorBlock from './FixableErrorBlock';
import type {
  UsageProvider,
  UsageSessionRow,
  UsageSummaryResponse,
  UsageSummaryRow,
  UsageSummarySeries,
  UsageTokensForApi,
} from '@/lib/usage/types';

type RangePreset = '7d' | '30d' | '90d' | 'custom';
type GroupBy = 'project' | 'provider' | 'model';
type Metric = 'usd' | 'tokens';
type ChartType = 'bubble' | 'line';
type LineMode = 'daily' | 'cumulative';
type SortKey = 'project' | 'provider' | 'model' | 'input' | 'output' | 'cacheRead' | 'cacheWrite' | 'cost' | 'percent' | 'sessions';
type SortDirection = 'asc' | 'desc';

interface SortConfig {
  key: SortKey;
  direction: SortDirection;
}

interface UsageViewProps {
  open: boolean;
  onClose: () => void;
}

interface UsageSettings {
  range: RangePreset;
  from: string;
  to: string;
  groupBy: GroupBy;
  metric: Metric;
  chartType: ChartType;
  lineMode: LineMode;
}

interface DrilldownSelection {
  project: string;
  label: string;
  day?: string;
  from?: string;
  to?: string;
}

const SETTINGS_KEY = 'cortex.usage.settings.v1';
const SERIES_COLORS = [
  '#19e08c',
  '#e8912d',
  '#60a5fa',
  '#f472b6',
  '#99f6e4',
  '#fde68a',
  '#c084fc',
  '#fca5a5',
  '#34d399',
  '#fb7185',
  '#a78bfa',
  '#38bdf8',
  '#fbbf24',
  '#4ade80',
  '#2dd4bf',
  '#818cf8',
  '#f97316',
  '#e879f9',
  '#22c55e',
  '#eab308',
];
type BubbleProvider = UsageProvider | 'mixed';

interface PackedProjectBubble {
  key: string;
  label: string;
  provider: BubbleProvider;
  costUsd: number | null;
  tokens: UsageTokensForApi;
  value: number;
  percent: number;
  radius: number;
  x: number;
  y: number;
  driftX: number;
  driftY: number;
  animationDuration: number;
  animationDelay: number;
  pulseDuration: number;
}

const DEFAULT_SETTINGS: UsageSettings = {
  range: '30d',
  from: daysAgo(29),
  to: today(),
  groupBy: 'project',
  metric: 'usd',
  chartType: 'bubble',
  lineMode: 'daily',
};

export default function UsageView({ open, onClose }: UsageViewProps) {
  const ui = useTranslations('interfaceLabels');
  const t = useTranslations('usage');
  const [settings, setSettings] = useState<UsageSettings>(DEFAULT_SETTINGS);
  const [now, setNow] = useState(() => Date.now());
  const [sort, setSort] = useState<SortConfig>({ key: 'cost', direction: 'desc' });
  const [drilldown, setDrilldown] = useState<DrilldownSelection | null>(null);
  const [sessionRows, setSessionRows] = useState<UsageSessionRow[]>([]);
  const [sessionsLoading, setSessionsLoading] = useState(false);

  useEffect(() => {
    try {
      const raw = localStorage.getItem(SETTINGS_KEY);
      if (!raw) return;
      const parsed = JSON.parse(raw);
      setSettings((current) => ({ ...current, ...parsed }));
    } catch {
      /* ignore invalid settings */
    }
  }, []);

  // The view stays mounted while closed, so its clock must restart on every opening;
  // otherwise countdowns are measured from the previous opening (a 5 h reset read as days).
  useEffect(() => {
    if (!open) return;
    setNow(Date.now());
    const timer = setInterval(() => setNow(Date.now()), 30_000);
    return () => clearInterval(timer);
  }, [open]);

  useEffect(() => {
    try {
      localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings));
    } catch {
      /* localStorage may be unavailable */
    }
  }, [settings]);

  useEffect(() => {
    setSettings((current) => (
      current.groupBy !== 'project' && current.chartType === 'bubble'
        ? { ...current, chartType: 'line' }
        : current
    ));
  }, [settings.groupBy, settings.chartType]);

  const range = useMemo(() => rangeForSettings(settings), [settings]);

  const { summary, quota, loading, error, setError, loadUsage } = useUsageData(open, range, settings.groupBy);

  const setSortBy = useCallback((key: SortKey) => {
    setSort((current) => (
      current.key === key
        ? { key, direction: current.direction === 'asc' ? 'desc' : 'asc' }
        : { key, direction: defaultSortDirection(key) }
    ));
  }, []);

  useEffect(() => {
    if (!drilldown) {
      setSessionRows([]);
      return;
    }
    let cancelled = false;
    setSessionsLoading(true);
    const params = new URLSearchParams({ project: drilldown.project });
    if (drilldown.day) params.set('day', drilldown.day);
    if (drilldown.from) params.set('from', drilldown.from);
    if (drilldown.to) params.set('to', drilldown.to);
    fetch(`/api/usage/sessions?${params}`)
      .then((res) => res.json().then((data) => ({ ok: res.ok, data })))
      .then(({ ok, data }) => {
        if (cancelled) return;
        if (!ok) throw new Error(data.error || 'Could not load sessions');
        setSessionRows(Array.isArray(data.rows) ? data.rows : []);
      })
      .catch((err) => {
        if (!cancelled) setError(err?.message || 'Could not load sessions');
      })
      .finally(() => {
        if (!cancelled) setSessionsLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [drilldown]);

  if (!open) return null;

  const rows = sortedRows(summary?.rows || [], sort);
  const scanning = summary?.scanning;
  const empty = !loading && !error && !scanning && summary && summary.totals.tokens.total === 0;
  const bubbleAvailable = settings.groupBy === 'project';
  const effectiveChartType: ChartType = bubbleAvailable ? settings.chartType : 'line';

  return (
    <AppOverlay className="usage-overlay" role="presentation">
      <section className="usage-panel" role="dialog" aria-modal="true" aria-label={ui('usageAndQuota')}>
        <header className="usage-header">
          <div className="usage-title">
            <Flame size={18} strokeWidth={2.4} aria-hidden="true" />
            <h2>{t('usageAndQuota')}</h2>
          </div>
          <div className="usage-header-actions">
            <RangeControls settings={settings} setSettings={setSettings} />
            <button
              type="button"
              className="usage-icon-btn"
              onClick={() => void loadUsage(true)}
              disabled={loading}
              aria-label={t('refreshUsage')}
              title={t('refresh')}
            >
              <RefreshCw size={16} strokeWidth={2.4} aria-hidden="true" />
            </button>
            <button type="button" className="usage-icon-btn" onClick={onClose} aria-label={t('closeUsage')} title={t('close')}>
              <X size={17} strokeWidth={2.4} aria-hidden="true" />
            </button>
          </div>
        </header>

        <div className="usage-body">
          {settings.range === 'custom' && (
            <div className="usage-custom-range">
              <input
                type="date"
                value={settings.from}
                onChange={(event) => setSettings((s) => ({ ...s, from: event.target.value || s.from }))}
                aria-label={t('fromDate')}
              />
              <input
                type="date"
                value={settings.to}
                onChange={(event) => setSettings((s) => ({ ...s, to: event.target.value || s.to }))}
                aria-label={t('toDate')}
              />
            </div>
          )}

          {error && (
            <FixableErrorBlock
              message={error}
              context={{ message: error, operation: 'Usage dashboard' }}
              compact
            />
          )}

          <QuotaStrip quota={quota} now={now} />

          <KpiStrip summary={summary} />

          <section className="usage-chart-section">
            <div className="usage-chart-toolbar">
              <SegmentedControl
                label={t('group')}
                options={[
                  ['project', t('project')],
                  ['provider', t('provider')],
                  ['model', t('model')],
                ]}
                value={settings.groupBy}
                onChange={(value) => {
                  const groupBy = value as GroupBy;
                  setSettings((s) => ({ ...s, groupBy, chartType: groupBy === 'project' ? s.chartType : 'line' }));
                }}
              />
              <SegmentedControl
                label={t('metric')}
                options={[
                  ['usd', 'USD'],
                  ['tokens', t('tokens')],
                ]}
                value={settings.metric}
                onChange={(value) => setSettings((s) => ({ ...s, metric: value as Metric }))}
              />
              <div className="usage-chart-type">
                <button
                  type="button"
                  className={effectiveChartType === 'bubble' ? 'active' : ''}
                  onClick={() => setSettings((s) => ({ ...s, chartType: 'bubble' }))}
                  disabled={!bubbleAvailable}
                  aria-pressed={effectiveChartType === 'bubble'}
                  title={bubbleAvailable ? t('bubble') : t('bubbleIsAvailable')}
                >
                  <Circle size={14} strokeWidth={2.4} aria-hidden="true" />
                  {ui('bubble')}
                </button>
                <button
                  type="button"
                  className={effectiveChartType === 'line' ? 'active' : ''}
                  onClick={() => setSettings((s) => ({ ...s, chartType: 'line' }))}
                  aria-pressed={effectiveChartType === 'line'}
                  title={t('line')}
                >
                  <LineChart size={14} strokeWidth={2.4} aria-hidden="true" />
                  {ui('line')}
                </button>
              </div>
              {effectiveChartType === 'line' && (
                <SegmentedControl
                  label={t('mode')}
                  options={[
                    ['daily', 'Daily'],
                    ['cumulative', 'Cumulative'],
                  ]}
                  value={settings.lineMode}
                  onChange={(value) => setSettings((s) => ({ ...s, lineMode: value as LineMode }))}
                />
              )}
            </div>

            <div className={`usage-chart-frame${effectiveChartType === 'bubble' ? ' bubble' : ''}`}>
              {scanning && (
                <div className="usage-scan-state">
                  <span>{t('scanningTranscripts')}</span>
                  <div className="usage-scan-track"><span style={{ width: `${scanning.pct}%` }} /></div>
                  <strong>{scanning.pct}%</strong>
                </div>
              )}
              {empty ? (
                <div className="usage-empty">{t('noUsage')}</div>
              ) : effectiveChartType === 'bubble' ? (
                <BubbleChart
                  summary={summary}
                  range={range}
                  metric={settings.metric}
                  onPick={(selection) => setDrilldown(selection)}
                />
              ) : (
                <LineUsageChart
                  summary={summary}
                  range={range}
                  metric={settings.metric}
                  lineMode={settings.lineMode}
                />
              )}
            </div>
          </section>

          <section className="usage-table-section">
            <div className="usage-table-title">
              <BarChart3 size={15} strokeWidth={2.4} aria-hidden="true" />
              <span>{t('breakdown')}</span>
            </div>
            <div className="usage-table-wrap">
              <table className="usage-table">
                <thead>
                  <tr>
                    <SortableTh active={sort.key === 'project'} direction={sort.direction} onClick={() => setSortBy('project')}>{t('project')}</SortableTh>
                    <SortableTh active={sort.key === 'provider'} direction={sort.direction} onClick={() => setSortBy('provider')}>{t('provider')}</SortableTh>
                    <SortableTh active={sort.key === 'model'} direction={sort.direction} onClick={() => setSortBy('model')}>{t('model')}</SortableTh>
                    <SortableTh active={sort.key === 'input'} direction={sort.direction} onClick={() => setSortBy('input')}>{t('in')}</SortableTh>
                    <SortableTh active={sort.key === 'output'} direction={sort.direction} onClick={() => setSortBy('output')}>{t('out')}</SortableTh>
                    <SortableTh active={sort.key === 'cacheRead'} direction={sort.direction} onClick={() => setSortBy('cacheRead')}>{t('cRead')}</SortableTh>
                    <SortableTh active={sort.key === 'cacheWrite'} direction={sort.direction} onClick={() => setSortBy('cacheWrite')}>{t('cWrite')}</SortableTh>
                    <SortableTh active={sort.key === 'cost'} direction={sort.direction} onClick={() => setSortBy('cost')}>{t('cost')}</SortableTh>
                    <SortableTh active={sort.key === 'percent'} direction={sort.direction} onClick={() => setSortBy('percent')}>%</SortableTh>
                    <SortableTh active={sort.key === 'sessions'} direction={sort.direction} onClick={() => setSortBy('sessions')}>{t('sessions')}</SortableTh>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((row) => (
                    <tr key={`${row.project}:${row.provider}:${row.model}`}>
                      <td title={row.project}>{row.projectLabel}</td>
                      <td><ProviderPill provider={row.provider} /></td>
                      <td title={row.model}>{row.model}</td>
                      <td>{formatTokens(row.tokens.input)}</td>
                      <td>{formatTokens(row.tokens.output)}</td>
                      <td>{formatTokens(row.tokens.cacheRead)}</td>
                      <td>{formatTokens(row.tokens.cacheWrite)}</td>
                      <td>{formatUsd(row.costUsd)}</td>
                      <td>{formatPercent(row.percentOfTotal * 100)}</td>
                      <td>{row.sessions}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
          </div>

        {drilldown && (
          <DrilldownPanel
            selection={drilldown}
            rows={sessionRows}
            loading={sessionsLoading}
            onClose={() => setDrilldown(null)}
          />
        )}
      </section>
    </AppOverlay>
  );
}

function RangeControls({ settings, setSettings }: {
  settings: UsageSettings;
  setSettings: (fn: (settings: UsageSettings) => UsageSettings) => void;
}) {
  const t = useTranslations('usage');
  const ranges: Array<[RangePreset, string]> = [['7d', '7d'], ['30d', '30d'], ['90d', '90d'], ['custom', t('custom')]];
  return (
    <div className="usage-range-controls">
      {ranges.map(([value, label]) => (
        <button
          key={value}
          type="button"
          className={settings.range === value ? 'active' : ''}
          onClick={() => setSettings((s) => {
            if (value === 'custom') return { ...s, range: value };
            const days = value === '7d' ? 6 : value === '90d' ? 89 : 29;
            return { ...s, range: value, from: daysAgo(days), to: today() };
          })}
          aria-pressed={settings.range === value}
        >
          {label}
        </button>
      ))}
    </div>
  );
}

function KpiStrip({ summary }: { summary: UsageSummaryResponse | null }) {
  const t = useTranslations('usage');
  const totals = summary?.totals;
  return (
    <section className="usage-kpis">
      <div className="usage-kpi">
        <span>{t('estCost')}</span>
        <strong>{formatUsd(totals?.costUsd ?? 0)}</strong>
        {!!totals?.unpricedTokens && <em>+ {formatTokens(totals.unpricedTokens)} unpriced</em>}
      </div>
      <div className="usage-kpi">
        <span>{t('tokens')}</span>
        <strong>{formatTokens(totals?.tokens.total || 0)}</strong>
      </div>
      <div className="usage-kpi wide">
        <span>{t('classes')}</span>
        <strong>
          in {formatTokens(totals?.tokens.input || 0)} - out {formatTokens(totals?.tokens.output || 0)} - cache {formatTokens(totals?.tokens.cacheRead || 0)}
        </strong>
      </div>
      <div className="usage-kpi">
        <span>{t('scope')}</span>
        <strong>{totals?.projects || 0} projects - {totals?.sessions || 0} sess.</strong>
      </div>
    </section>
  );
}

function BubbleChart({ summary, range, metric, onPick }: {
  summary: UsageSummaryResponse | null;
  range: { from: string; to: string };
  metric: Metric;
  onPick: (selection: DrilldownSelection) => void;
}) {
  const ui = useTranslations('interfaceLabels');
  const t = useTranslations('usage');
  const width = 940;
  const height = 460;
  const bubbles = useMemo(() => buildProjectBubbles(summary?.series || [], metric, width, height), [summary?.series, metric]);

  if (!summary) return <div className="usage-empty">{t('loadingUsage')}</div>;
  if (!bubbles.length) return <div className="usage-empty">{ui('no')} {metric === 'usd' ? 'priced' : ''} project usage in this range</div>;

  return (
    <svg className="usage-svg usage-bubble-svg" viewBox={`0 0 ${width} ${height}`} preserveAspectRatio="xMidYMid meet" role="img" aria-label={ui('projectUsageBubbleChart')}>
      <defs>
        <radialGradient id="usageBubbleClaude" cx="35%" cy="28%" r="72%">
          <stop offset="0%" stopColor="#fff7ed" stopOpacity="0.95" />
          <stop offset="18%" stopColor="#f59e0b" stopOpacity="0.9" />
          <stop offset="100%" stopColor="#241005" stopOpacity="0.96" />
        </radialGradient>
        <radialGradient id="usageBubbleCodex" cx="35%" cy="28%" r="72%">
          <stop offset="0%" stopColor="#eff6ff" stopOpacity="0.95" />
          <stop offset="18%" stopColor="#38bdf8" stopOpacity="0.9" />
          <stop offset="100%" stopColor="#071827" stopOpacity="0.96" />
        </radialGradient>
        <radialGradient id="usageBubbleMeta" cx="35%" cy="28%" r="72%">
          <stop offset="0%" stopColor="#eef2ff" stopOpacity="0.95" />
          <stop offset="18%" stopColor="#8b5cf6" stopOpacity="0.9" />
          <stop offset="100%" stopColor="#1e103f" stopOpacity="0.96" />
        </radialGradient>
        <radialGradient id="usageBubbleAntigravity" cx="35%" cy="28%" r="72%">
          <stop offset="0%" stopColor="#f0fdfa" stopOpacity="0.95" />
          <stop offset="18%" stopColor="#2dd4bf" stopOpacity="0.9" />
          <stop offset="100%" stopColor="#042f2e" stopOpacity="0.96" />
        </radialGradient>
        <radialGradient id="usageBubbleMixed" cx="35%" cy="28%" r="72%">
          <stop offset="0%" stopColor="#ecfdf5" stopOpacity="0.95" />
          <stop offset="18%" stopColor="#22c55e" stopOpacity="0.9" />
          <stop offset="100%" stopColor="#052e18" stopOpacity="0.96" />
        </radialGradient>
        <filter id="usageBubbleShadow" x="-35%" y="-35%" width="170%" height="170%">
          <feDropShadow dx="0" dy="10" stdDeviation="9" floodColor="#000000" floodOpacity="0.45" />
        </filter>
      </defs>
      <rect x="0" y="0" width={width} height={height} rx="16" className="usage-bubble-board-bg" />
      {bubbles.map((bubble) => {
        const clickable = bubble.key !== 'other';
        const labelLines = bubbleLabelLines(bubble.label, bubble.radius, t('project'));
        const labelSize = clamp(bubble.radius / 4.8, 10, 21);
        const valueSize = clamp(bubble.radius / 4.4, 11, 24);
        const metaSize = clamp(bubble.radius / 6.5, 9, 14);
        const providerText = providerLabel(bubble.provider);
        const valueLabel = metric === 'usd' ? formatUsd(bubble.costUsd) : formatTokens(bubble.tokens.total);
        const animationBegin = `${bubble.animationDelay.toFixed(2)}s`;
        const driftDuration = `${bubble.animationDuration.toFixed(2)}s`;
        const pulseDuration = `${bubble.pulseDuration.toFixed(2)}s`;
        const pick = () => {
          if (!clickable) return;
          onPick({ project: bubble.key, label: bubble.label, from: range.from, to: range.to });
        };
        return (
          <g
            key={bubble.key}
            className={`usage-bubble-node ${clickable ? '' : 'disabled'}`}
            transform={`translate(${bubble.x} ${bubble.y})`}
            role={clickable ? 'button' : undefined}
            tabIndex={clickable ? 0 : undefined}
            onClick={pick}
            onKeyDown={(event) => {
              if (event.key === 'Enter' || event.key === ' ') {
                event.preventDefault();
                pick();
              }
            }}
          >
            <title>{`${bubble.label} - ${metric === 'usd' ? formatUsd(bubble.costUsd) : formatTokens(bubble.tokens.total)} - ${formatPercent(bubble.percent * 100)} - ${providerText}`}</title>
            <animateTransform
              className="usage-bubble-motion"
              attributeName="transform"
              type="translate"
              additive="sum"
              values={bubbleDriftValues(bubble)}
              dur={driftDuration}
              begin={animationBegin}
              repeatCount="indefinite"
            />
            <circle
              r={bubble.radius}
              fill={`url(#${bubbleGradientId(bubble.provider)})`}
              stroke={bubbleStroke(bubble.provider)}
              strokeWidth={3.2}
              filter="url(#usageBubbleShadow)"
              className="usage-bubble-circle"
            >
              <animate
                className="usage-bubble-motion"
                attributeName="stroke-opacity"
                values="0.78;1;0.72;0.92;0.78"
                dur={pulseDuration}
                begin={animationBegin}
                repeatCount="indefinite"
              />
            </circle>
            <circle r={bubble.radius - 5} fill="none" stroke={bubbleStroke(bubble.provider)} strokeOpacity="0.22" strokeWidth={1.4} className="usage-bubble-rim">
              <animate
                className="usage-bubble-motion"
                attributeName="r"
                values={`${Math.max(1, bubble.radius - 7)};${Math.max(1, bubble.radius - 3)};${Math.max(1, bubble.radius - 7)}`}
                dur={pulseDuration}
                begin={animationBegin}
                repeatCount="indefinite"
              />
              <animate
                className="usage-bubble-motion"
                attributeName="stroke-opacity"
                values="0.12;0.34;0.16;0.28;0.12"
                dur={pulseDuration}
                begin={animationBegin}
                repeatCount="indefinite"
              />
            </circle>
            <text textAnchor="middle" dominantBaseline="middle" className="usage-bubble-text">
              {labelLines.map((line, index) => (
                <tspan
                  key={line}
                  x="0"
                  y={(index - (labelLines.length - 1) / 2) * (labelSize * 1.05) - valueSize * 0.55}
                  className="usage-bubble-label"
                  fontSize={labelSize}
                >
                  {line}
                </tspan>
              ))}
              <tspan x="0" y={labelLines.length > 1 ? valueSize * 0.72 : valueSize * 0.54} className="usage-bubble-value" fontSize={valueSize}>
                {valueLabel}
              </tspan>
              <tspan x="0" y={labelLines.length > 1 ? valueSize * 1.55 : valueSize * 1.38} className="usage-bubble-share" fontSize={metaSize}>
                {formatPercent(bubble.percent * 100)} - {providerText}
              </tspan>
            </text>
          </g>
        );
      })}
    </svg>
  );
}

function LineUsageChart({ summary, range, metric, lineMode }: {
  summary: UsageSummaryResponse | null;
  range: { from: string; to: string };
  metric: Metric;
  lineMode: LineMode;
}) {
  const ui = useTranslations('interfaceLabels');
  const t = useTranslations('usage');
  const days = useMemo(() => daysBetween(range.from, range.to), [range.from, range.to]);
  const series = summary?.series || [];
  const width = 940;
  const height = 360;
  const left = 62;
  const right = 28;
  const top = 26;
  const bottom = 42;
  const xStep = days.length > 1 ? (width - left - right) / (days.length - 1) : 0;
  const lines = series.map((item, index) => {
    const pointMap = new Map(item.points.map((point) => [point.day, metricValue(point, metric)]));
    let running = 0;
    const values = days.map((day) => {
      const daily = pointMap.get(day) || 0;
      running += daily;
      return lineMode === 'cumulative' ? running : daily;
    });
    return { item, values, color: SERIES_COLORS[index % SERIES_COLORS.length] };
  });
  const max = Math.max(...lines.flatMap((line) => line.values), 0);
  const legendItems = lines
    .map(({ item, color }) => ({
      item,
      color,
      total: metricValue(item, metric),
      unpricedTokens: item.unpricedTokens || 0,
    }))
    .filter((entry) => entry.total > 0 || (metric === 'usd' && entry.unpricedTokens > 0));

  if (!summary) return <div className="usage-empty">{t('loadingUsage')}</div>;

  return (
    <div className="usage-line-chart">
      <svg className="usage-svg" viewBox={`0 0 ${width} ${height}`} preserveAspectRatio="xMinYMin meet" role="img" aria-label={ui('usageLineChart')}>
        {[0, 0.25, 0.5, 0.75, 1].map((ratio) => {
          const y = top + (1 - ratio) * (height - top - bottom);
          const value = max * ratio;
          return (
            <g key={ratio}>
              <line x1={left} y1={y} x2={width - right} y2={y} className="usage-grid-line" />
              <text x={12} y={y + 4} className="usage-axis-text">{metric === 'usd' ? formatUsd(value) : formatTokens(value)}</text>
            </g>
          );
        })}
        {days.map((day, index) => {
          const x = left + index * xStep;
          return shouldLabelDay(index, days.length)
            ? <text key={day} x={x} y={height - 14} textAnchor="middle" className="usage-axis-text">{shortDay(day)}</text>
            : null;
        })}
        {lines.map(({ item, values, color }) => {
          const points = values.map((value, index) => {
            const x = left + index * xStep;
            const y = max > 0 ? top + (1 - value / max) * (height - top - bottom) : height - bottom;
            return `${x},${y}`;
          });
          return (
            <g key={item.key}>
              <polyline points={points.join(' ')} fill="none" stroke={color} strokeWidth={2.2} className="usage-line" />
              {values.map((value, index) => value > 0 ? (
                <circle key={`${item.key}:${days[index]}`} cx={left + index * xStep} cy={max > 0 ? top + (1 - value / max) * (height - top - bottom) : height - bottom} r={3} fill={color}>
                  <title>{`${item.label} - ${days[index]} - ${metric === 'usd' ? formatUsd(value) : formatTokens(value)}`}</title>
                </circle>
              ) : null)}
            </g>
          );
        })}
      </svg>
      {!!legendItems.length && (
        <div className="usage-line-legend" aria-label={ui('lineChartColorLegend')}>
          {legendItems.map(({ item, color, total, unpricedTokens }) => (
            <div key={item.key} className="usage-line-legend-item" title={item.label}>
              <i style={{ background: color }} aria-hidden="true" />
              <span className="usage-line-legend-name">{item.label}</span>
              <em>{metric === 'usd' ? total > 0 ? formatUsd(total) : `${formatTokens(unpricedTokens)} unpriced` : formatTokens(total)}</em>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

function DrilldownPanel({ selection, rows, loading, onClose }: {
  selection: DrilldownSelection;
  rows: UsageSessionRow[];
  loading: boolean;
  onClose: () => void;
}) {
  const t = useTranslations('usage');
  const rangeLabel = selection.day
    ? shortDay(selection.day)
    : selection.from && selection.to
      ? `${shortDay(selection.from)} - ${shortDay(selection.to)}`
      : t('selectedRange');
  return (
    <aside className="usage-drilldown">
      <div className="usage-drilldown-head">
        <div>
          <strong>{selection.label}</strong>
          <span>{rangeLabel}</span>
        </div>
        <button type="button" className="usage-icon-btn" onClick={onClose} aria-label={t('closeSessions')} title={t('close')}>
          <X size={16} strokeWidth={2.4} aria-hidden="true" />
        </button>
      </div>
      {loading ? <div className="usage-empty">{t('loadingSessions')}</div> : (
        <div className="usage-session-list">
          {rows.map((row) => (
            <div key={`${row.day}:${row.project}:${row.provider}:${row.id}:${row.model}`} className="usage-session-row">
              <div>
                <strong title={row.title || row.id}>{row.title || row.id.slice(0, 8)}</strong>
                <span>{row.model}</span>
              </div>
              <ProviderPill provider={row.provider} />
              <span>{formatTokens(row.tokens.total)}</span>
              <span>{formatUsd(row.costUsd)}</span>
            </div>
          ))}
          {!rows.length && <div className="usage-empty">{t('noSessions')}</div>}
        </div>
      )}
    </aside>
  );
}

function SegmentedControl({ label, options, value, onChange }: {
  label: string;
  options: Array<[string, string]>;
  value: string;
  onChange: (value: string) => void;
}) {
  return (
    <div className="usage-segmented" aria-label={label}>
      <span>{label}</span>
      {options.map(([optionValue, optionLabel]) => (
        <button
          key={optionValue}
          type="button"
          className={value === optionValue ? 'active' : ''}
          onClick={() => onChange(optionValue)}
          aria-pressed={value === optionValue}
        >
          {optionLabel}
        </button>
      ))}
    </div>
  );
}

function SortableTh({ active, direction, onClick, children }: {
  active: boolean;
  direction: SortDirection;
  onClick: (event: MouseEvent<HTMLButtonElement>) => void;
  children: string;
}) {
  const Icon = direction === 'asc' ? ArrowUp : ArrowDown;
  return (
    <th aria-sort={active ? (direction === 'asc' ? 'ascending' : 'descending') : 'none'}>
      <button type="button" className={active ? 'active' : ''} onClick={onClick}>
        {children}
        {active && <Icon size={12} strokeWidth={2.6} aria-hidden="true" />}
      </button>
    </th>
  );
}

function ProviderPill({ provider }: { provider: UsageProvider }) {
  const t = useTranslations('usage');
  return <span className={`usage-provider-pill ${provider}`}>{providerLabel(provider)}</span>;
}

function rangeForSettings(settings: UsageSettings): { from: string; to: string } {
  if (settings.range === 'custom') return { from: settings.from, to: settings.to };
  const days = settings.range === '7d' ? 6 : settings.range === '90d' ? 89 : 29;
  return { from: daysAgo(days), to: today() };
}

function metricValue(point: { costUsd: number | null; tokens: UsageTokensForApi }, metric: Metric): number {
  return metric === 'usd' ? (point.costUsd || 0) : point.tokens.total;
}

function buildProjectBubbles(series: UsageSummarySeries[], metric: Metric, width: number, height: number): PackedProjectBubble[] {
  const raw = series
    .map((item) => ({
      key: item.key,
      label: item.label,
      provider: item.provider || 'mixed',
      costUsd: item.costUsd,
      tokens: item.tokens,
      value: metricValue(item, metric),
    }))
    .filter((item) => item.value > 0)
    .sort((a, b) => b.value - a.value);
  if (!raw.length) return [];

  const max = raw[0].value;
  const total = raw.reduce((sum, item) => sum + item.value, 0);
  const maxRadius = raw.length <= 5 ? 124 : raw.length <= 9 ? 108 : 94;
  const minRadius = raw.length <= 8 ? 44 : 34;
  const bubbles: PackedProjectBubble[] = raw.map((item) => ({
    ...item,
    provider: item.provider === 'claude' || item.provider === 'codex' || item.provider === 'meta' || item.provider === 'antigravity' ? item.provider : 'mixed',
    percent: total ? item.value / total : 0,
    radius: clamp(Math.sqrt(item.value / max) * maxRadius, minRadius, maxRadius),
    x: width / 2,
    y: height / 2,
    driftX: 0,
    driftY: 0,
    animationDuration: 10,
    animationDelay: 0,
    pulseDuration: 7,
  }));

  const area = bubbles.reduce((sum, bubble) => sum + Math.PI * bubble.radius * bubble.radius, 0);
  const areaLimit = width * height * 0.58;
  const scale = area > areaLimit ? Math.sqrt(areaLimit / area) : 1;
  for (const bubble of bubbles) {
    bubble.radius = clamp(bubble.radius * scale, 30, maxRadius);
  }

  const centerX = width / 2;
  const centerY = height / 2;
  const padding = 14;
  const goldenAngle = Math.PI * (3 - Math.sqrt(5));

  bubbles.forEach((bubble, index) => {
    const angle = index * goldenAngle;
    const distance = Math.sqrt(index) * 58;
    bubble.x = clamp(centerX + Math.cos(angle) * distance * 1.28, bubble.radius + padding, width - bubble.radius - padding);
    bubble.y = clamp(centerY + Math.sin(angle) * distance * 0.82, bubble.radius + padding, height - bubble.radius - padding);
  });

  for (let step = 0; step < 320; step++) {
    for (let i = 0; i < bubbles.length; i++) {
      for (let j = i + 1; j < bubbles.length; j++) {
        const a = bubbles[i];
        const b = bubbles[j];
        let dx = b.x - a.x;
        let dy = b.y - a.y;
        let distance = Math.sqrt(dx * dx + dy * dy);
        if (!distance) {
          dx = 0.01 * (j + 1);
          dy = 0.01 * (i + 1);
          distance = Math.sqrt(dx * dx + dy * dy);
        }
        const minDistance = a.radius + b.radius + 7;
        if (distance >= minDistance) continue;
        const shift = (minDistance - distance) / distance / 2;
        const shiftX = dx * shift;
        const shiftY = dy * shift;
        a.x -= shiftX;
        a.y -= shiftY;
        b.x += shiftX;
        b.y += shiftY;
      }
    }

    for (const bubble of bubbles) {
      const rankPull = clamp(bubble.radius / maxRadius, 0.45, 1);
      const pull = (step < 210 ? 0.014 : 0.006) * rankPull;
      bubble.x += (centerX - bubble.x) * pull;
      bubble.y += (centerY - bubble.y) * pull;
      bubble.x = clamp(bubble.x, bubble.radius + padding, width - bubble.radius - padding);
      bubble.y = clamp(bubble.y, bubble.radius + padding, height - bubble.radius - padding);
    }
  }

  for (const bubble of bubbles) {
    const hash = hashString(bubble.key);
    const angle = ((hash % 360) / 180) * Math.PI;
    const drift = clamp(bubble.radius * 0.045, 2.2, 6.4);
    bubble.driftX = Math.cos(angle) * drift;
    bubble.driftY = Math.sin(angle) * drift * 0.82;
    bubble.animationDuration = 8.4 + (hash % 520) / 100;
    bubble.animationDelay = -(((hash >>> 8) % 900) / 100);
    bubble.pulseDuration = 5.8 + ((hash >>> 16) % 420) / 100;
  }

  return bubbles;
}

function bubbleDriftValues(bubble: PackedProjectBubble): string {
  const x = bubble.driftX;
  const y = bubble.driftY;
  const x2 = -x * 0.72;
  const y2 = -y * 0.72;
  return `0 0; ${x.toFixed(2)} ${y.toFixed(2)}; 0 0; ${x2.toFixed(2)} ${y2.toFixed(2)}; 0 0`;
}

function bubbleGradientId(provider: BubbleProvider): string {
  if (provider === 'claude') return 'usageBubbleClaude';
  if (provider === 'codex') return 'usageBubbleCodex';
  if (provider === 'meta') return 'usageBubbleMeta';
  if (provider === 'antigravity') return 'usageBubbleAntigravity';
  return 'usageBubbleMixed';
}

function bubbleStroke(provider: BubbleProvider): string {
  if (provider === 'claude') return '#f59e0b';
  if (provider === 'codex') return '#38bdf8';
  if (provider === 'meta') return '#8b5cf6';
  if (provider === 'antigravity') return '#2dd4bf';
  return '#22c55e';
}

function providerLabel(provider: BubbleProvider): string {
  if (provider === 'claude') return 'Claude';
  if (provider === 'codex') return 'Codex';
  if (provider === 'meta') return 'Meta';
  if (provider === 'antigravity') return 'Antigravity';
  return 'Mixed';
}

function bubbleLabelLines(label: string, radius: number, projectLabel: string): string[] {
  const clean = label.replace(/[\\/_-]+/g, ' ').replace(/\s+/g, ' ').trim() || projectLabel;
  const maxChars = Math.max(5, Math.floor(radius / 4.2));
  if (clean.length <= maxChars) return [clean];

  const words = clean.split(' ');
  const lines: string[] = [];
  let current = '';

  for (const word of words) {
    if (!current) {
      current = word;
    } else if (`${current} ${word}`.length <= maxChars) {
      current = `${current} ${word}`;
    } else {
      lines.push(truncateBubbleText(current, maxChars));
      current = word;
    }
    if (lines.length === 2) break;
  }

  if (lines.length < 2 && current) lines.push(truncateBubbleText(current, maxChars));
  return lines.slice(0, 2);
}

function truncateBubbleText(value: string, maxChars: number): string {
  if (value.length <= maxChars) return value;
  if (maxChars <= 4) return value.slice(0, maxChars);
  return `${value.slice(0, maxChars - 3)}...`;
}

function sortedRows(rows: UsageSummaryRow[], sort: SortConfig): UsageSummaryRow[] {
  return [...rows].sort((a, b) => {
    const result = compareRows(a, b, sort.key);
    const directed = sort.direction === 'asc' ? result : -result;
    return directed || compareRows(a, b, 'project') || compareRows(a, b, 'provider') || compareRows(a, b, 'model');
  });
}

function compareRows(a: UsageSummaryRow, b: UsageSummaryRow, key: SortKey): number {
  if (key === 'project') return compareText(a.projectLabel, b.projectLabel);
  if (key === 'provider') return compareText(a.provider, b.provider);
  if (key === 'model') return compareText(a.model, b.model);
  return compareNumber(rowSortValue(a, key), rowSortValue(b, key));
}

function rowSortValue(row: UsageSummaryRow, key: SortKey): number {
  if (key === 'input') return row.tokens.input;
  if (key === 'output') return row.tokens.output;
  if (key === 'cacheRead') return row.tokens.cacheRead;
  if (key === 'cacheWrite') return row.tokens.cacheWrite;
  if (key === 'percent') return row.percentOfTotal;
  if (key === 'sessions') return row.sessions;
  return row.costUsd ?? Number.NEGATIVE_INFINITY;
}

function compareText(a: string, b: string): number {
  return a.localeCompare(b, undefined, { sensitivity: 'base', numeric: true });
}

function compareNumber(a: number, b: number): number {
  return a - b;
}

function defaultSortDirection(key: SortKey): SortDirection {
  return key === 'project' || key === 'provider' || key === 'model' ? 'asc' : 'desc';
}

function formatTokens(value: number): string {
  if (!Number.isFinite(value)) return '0';
  const abs = Math.abs(value);
  if (abs >= 1_000_000_000) return `${trimNumber(value / 1_000_000_000)}B`;
  if (abs >= 1_000_000) return `${trimNumber(value / 1_000_000)}M`;
  if (abs >= 1_000) return `${trimNumber(value / 1_000)}K`;
  return String(Math.round(value));
}

function formatUsd(value: number | null | undefined): string {
  if (value == null) return '-';
  if (value > 0 && value < 0.00001) return '<$0.00001';
  if (value > 0 && value < 0.01) return `$${value.toFixed(5).replace(/0+$/, '')}`;
  return `$${value.toFixed(2)}`;
}

function formatPercent(value: number): string {
  if (!Number.isFinite(value)) return '0%';
  if (value > 0 && value < 0.1) return '<0.1%';
  return `${value.toFixed(value < 10 ? 1 : 0)}%`;
}

function trimNumber(value: number): string {
  return value >= 10 ? value.toFixed(1).replace(/\.0$/, '') : value.toFixed(2).replace(/0$/, '').replace(/\.0$/, '');
}

function formatTime(value: string): string {
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) return '';
  return date.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
}

function formatReset(resetsAt: number, now: number): string {
  if (!resetsAt) return '';
  const diff = resetsAt * 1000 - now;
  if (diff <= 0) return 'resetting';
  const minutes = Math.ceil(diff / 60_000);
  if (minutes < 60) return `${minutes}m`;
  const hours = Math.floor(minutes / 60);
  return `${hours}h ${String(minutes % 60).padStart(2, '0')}m`;
}

function daysBetween(from: string, to: string): string[] {
  const start = parseLocalDay(from);
  const end = parseLocalDay(to);
  if (!start || !end || start > end) return [];
  const out: string[] = [];
  const cursor = new Date(start);
  while (cursor <= end && out.length < 370) {
    out.push(dayString(cursor));
    cursor.setDate(cursor.getDate() + 1);
  }
  return out;
}

function daysAgo(days: number): string {
  const date = new Date();
  date.setHours(0, 0, 0, 0);
  date.setDate(date.getDate() - days);
  return dayString(date);
}

function today(): string {
  const date = new Date();
  date.setHours(0, 0, 0, 0);
  return dayString(date);
}

function parseLocalDay(value: string): Date | null {
  const match = value.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!match) return null;
  return new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
}

function dayString(date: Date): string {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
}

function shortDay(day: string): string {
  const date = parseLocalDay(day);
  if (!date) return day.slice(5);
  return date.toLocaleDateString([], { month: 'short', day: 'numeric' });
}

function shouldLabelDay(index: number, count: number): boolean {
  if (count <= 8) return true;
  const every = Math.ceil(count / 6);
  return index === 0 || index === count - 1 || index % every === 0;
}

function hashString(value: string): number {
  let hash = 0;
  for (let i = 0; i < value.length; i++) hash = (hash * 31 + value.charCodeAt(i)) >>> 0;
  return hash;
}

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}
