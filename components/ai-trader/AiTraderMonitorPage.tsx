'use client';

import { useTranslations } from 'next-intl';
import { useCallback, useEffect, useMemo, useState } from 'react';
import type { AiTraderMonitorSnapshot } from '@/lib/ai-trader-monitor';
import styles from './ai-trader-monitor.module.css';

type MonitorResponse = { snapshot: AiTraderMonitorSnapshot; writtenAt: string | null };
type Freshness = { kind: 'live' | 'stale' | 'starting' | 'not_connected'; label: string };

export default function AiTraderMonitorPage() {
  const ui = useTranslations('interfaceLabels');
  const [data, setData] = useState<MonitorResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);

  const refresh = useCallback(async () => {
    try {
      const response = await fetch('/api/ai-trader/monitor/snapshot', { cache: 'no-store' });
      const body = await response.json().catch(() => ({}));
      if (!response.ok || !body?.snapshot) throw new Error(body?.error || 'Could not read the AI Trader account monitor.');
      setData(body as MonitorResponse);
      setError(null);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Could not read the AI Trader account monitor.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void refresh();
    const timer = window.setInterval(() => {
      if (document.visibilityState === 'visible') void refresh();
    }, 5_000);
    return () => window.clearInterval(timer);
  }, [refresh]);

  const snapshot = data?.snapshot;
  const freshness = useMemo(() => monitorFreshness(snapshot), [snapshot]);
  const unrealizedPnl = useMemo(
    () => snapshot?.positions.reduce((total, position) => total + position.unrealizedPnl, 0) ?? 0,
    [snapshot],
  );

  return (
    <main className={styles.page}>
      <div className={styles.shell}>
        <header className={styles.header}>
          <div className={styles.brand}>
            <p>AI TRADER <span>//</span> HYPERLIQUID</p>
            <h1>{ui('accountMonitor')}</h1>
            <div className={styles.identityLine}>
              <span>{snapshot?.address || ui('accountDisconnected')}</span>
              <span>{snapshot?.network || ui('mainnet')}</span>
              <span>{snapshot ? humanize(snapshot.accountMode) : ui('accountState')}</span>
              <span className={styles.readOnly}>{ui('monitorReadOnly')}</span>
            </div>
          </div>
          <div className={styles.headerActions}>
            <span className={`${styles.status} ${styles[freshness.kind]}`} aria-live="polite"><i />{freshness.label}</span>
            <button type="button" className={styles.refresh} onClick={() => void refresh()} disabled={loading}>
              {loading ? ui('monitorRefreshing') : ui('monitorRefresh')}
            </button>
          </div>
        </header>

        {error ? <div className={styles.error} role="alert">{error}</div> : null}

        {!snapshot ? (
          <section className={styles.empty}><p>{ui('loadingAITraderSHyperliquidAccount')}</p></section>
        ) : !snapshot.configured ? (
          <section className={styles.empty}>
            <p className={styles.emptyKicker}>{ui('traderAccount')}</p>
            <h2>{ui('connectHyperliquidInAITrader')}</h2>
            <p>{ui('monitorScopeHint')}</p>
          </section>
        ) : (
          <>
            <section className={styles.metrics} aria-label={ui('accountTotals')}>
              <Metric label={ui('accountEquity')} value={money(snapshot.balance?.total)} />
              <Metric label={ui('available')} value={money(snapshot.balance?.free)} />
              <Metric label={ui('marginUsed')} value={money(snapshot.balance?.used)} />
              <Metric label={ui('unrealizedPnL')} value={signedMoney(unrealizedPnl)} tone={unrealizedPnl} />
              <Metric label={ui('openPositions')} value={String(snapshot.positions.length)} />
              <Metric label={ui('openOrders')} value={String(snapshot.openOrders.length)} />
            </section>

            <section className={styles.overviewGrid}>
              <article className={styles.panel}>
                <PanelTitle title={ui('accountStateHeading')} note={snapshot.balanceSource === 'spotClearinghouseState' ? 'UNIFIED COLLATERAL' : 'PERPETUAL ACCOUNT'} />
                <dl className={styles.stateList}>
                  <div><dt>{ui('collateral')}</dt><dd>{money(snapshot.collateral?.total, snapshot.collateral?.token || 'USDC')}</dd></div>
                  <div><dt>{ui('collateralAvailable')}</dt><dd>{money(snapshot.collateral?.available, snapshot.collateral?.token || 'USDC')}</dd></div>
                  <div><dt>{ui('httpAccountRefresh')}</dt><dd>{formatDate(snapshot.lastRefreshedAt)}</dd></div>
                  <div><dt>{ui('webSocketUpdate')}</dt><dd>{formatDate(snapshot.socket.lastMessageAt)}</dd></div>
                  <div><dt>{ui('closedFillsSynced')}</dt><dd>{formatDate(snapshot.lastFillsUpdatedAt)}</dd></div>
                  <div><dt>{ui('socket')}</dt><dd className={styles.socketValue}>{humanize(snapshot.socket.phase)}</dd></div>
                </dl>
              </article>
              <article className={`${styles.panel} ${styles.equityPanel}`}>
                <PanelTitle title={ui('equityHistory')} note="24H · 60S SAMPLES" />
                <EquityChart history={snapshot.equityHistory} />
              </article>
            </section>

            <section className={styles.panel}>
              <PanelTitle title={ui('openPositions')} note={`${snapshot.positions.length} ACTIVE`} />
              {snapshot.positions.length ? (
                <div className={styles.tableWrap}>
                  <table>
                    <thead><tr><th>{ui('market')}</th><th>{ui('side')}</th><th>{ui('size')}</th><th>{ui('entry')}</th><th>{ui('mark')}</th><th>{ui('notional')}</th><th>{ui('leverage')}</th><th>{ui('unrealizedPnL')}</th><th>{ui('roe')}</th><th>{ui('liquidation')}</th></tr></thead>
                    <tbody>{snapshot.positions.map((position) => (
                      <tr key={`${position.symbol}:${position.side}`}>
                        <td><strong>{compactSymbol(position.symbol)}</strong><small>{position.marginMode || (position.isolated ? ui('isolated') : ui('cross'))}</small></td>
                        <td><SideBadge side={position.side} /></td>
                        <td>{number(position.contracts)}</td>
                        <td>{money(position.entryPrice)}</td>
                        <td>{money(position.markPrice)}</td>
                        <td>{money(position.notional)}</td>
                        <td>{position.leverage ? `${number(position.leverage)}×` : '—'}</td>
                        <td className={toneClass(position.unrealizedPnl)}>{signedMoney(position.unrealizedPnl)}</td>
                        <td className={toneClass(position.percentage)}>{percent(position.percentage)}</td>
                        <td><span>{money(position.liquidationPrice)}</span><small>{liquidationDistance(position.markPrice, position.liquidationPrice)}</small></td>
                      </tr>
                    ))}</tbody>
                  </table>
                </div>
              ) : <EmptyRow>{ui('noOpenPositions')}</EmptyRow>}
            </section>

            <section className={styles.panel}>
              <PanelTitle title={ui('openOrders')} note={`${snapshot.openOrders.length} PENDING`} />
              {snapshot.openOrders.length ? (
                <div className={styles.tableWrap}>
                  <table>
                    <thead><tr><th>{ui('market')}</th><th>{ui('side')}</th><th>{ui('type')}</th><th>{ui('amount')}</th><th>{ui('price')}</th><th>{ui('filled')}</th><th>{ui('reduceOnly')}</th><th>{ui('created')}</th></tr></thead>
                    <tbody>{snapshot.openOrders.map((order) => (
                      <tr key={order.id}>
                        <td><strong>{compactSymbol(order.symbol)}</strong><small>#{order.id}</small></td>
                        <td><SideBadge side={order.side === 'sell' ? 'short' : 'long'} /></td>
                        <td>{humanize(order.type)}</td><td>{number(order.amount)}</td><td>{money(order.price)}</td><td>{number(order.filled)}</td>
                        <td>{order.reduceOnly ? ui('monitorYes') : '—'}</td><td>{age(order.timestamp)}</td>
                      </tr>
                    ))}</tbody>
                  </table>
                </div>
              ) : <EmptyRow>{ui('noOpenOrders')}</EmptyRow>}
            </section>

            <section className={styles.lowerGrid}>
              <article className={styles.panel}>
                <PanelTitle title={ui('recentClosedFills')} note={snapshot.lastFillsUpdatedAt ? `SYNCED ${age(snapshot.lastFillsUpdatedAt)}` : 'NO FILL SYNC YET'} />
                {snapshot.recentClosedFills.length ? (
                  <div className={styles.tableWrap}>
                    <table>
                      <thead><tr><th>{ui('market')}</th><th>{ui('side')}</th><th>{ui('size')}</th><th>{ui('price')}</th><th>{ui('netPnL')}</th><th>{ui('closed')}</th></tr></thead>
                      <tbody>{snapshot.recentClosedFills.map((fill) => (
                        <tr key={fill.id}>
                          <td><strong>{compactSymbol(fill.symbol)}</strong><small>{ui('fee')} {money(fill.fee)}</small></td>
                          <td><SideBadge side={fill.side === 'sell' ? 'short' : 'long'} /></td>
                          <td>{number(fill.amount)}</td><td>{money(fill.price)}</td>
                          <td className={toneClass(fill.netPnl)}>{signedMoney(fill.netPnl)}</td><td>{age(fill.timestamp)}</td>
                        </tr>
                      ))}</tbody>
                    </table>
                  </div>
                ) : <EmptyRow>{ui('closedFillsHint')}</EmptyRow>}
              </article>
              <article className={styles.panel}>
                <PanelTitle title={ui('coinPerformance')} note="NET OF FEES" />
                {snapshot.coinStats.length ? (
                  <div className={styles.tableWrap}>
                    <table>
                      <thead><tr><th>{ui('market')}</th><th>{ui('trades')}</th><th>{ui('wL')}</th><th>{ui('winRate')}</th><th>{ui('netPnL')}</th></tr></thead>
                      <tbody>{snapshot.coinStats.map((stat) => (
                        <tr key={stat.symbol}>
                          <td><strong>{compactSymbol(stat.symbol)}</strong></td><td>{stat.trades}</td><td>{stat.wins} / {stat.losses}</td>
                          <td>{winRate(stat.wins, stat.losses)}</td><td className={toneClass(stat.netPnl)}>{signedMoney(stat.netPnl)}</td>
                        </tr>
                      ))}</tbody>
                    </table>
                  </div>
                ) : <EmptyRow>{ui('coinPerformanceHint')}</EmptyRow>}
              </article>
            </section>
          </>
        )}
        <footer className={styles.footer}>
          <span>{ui('monitorDisclaimer')}</span>
          <span>{snapshot?.lastError ? ui('runtimeNote', { value: snapshot.lastError }) : ui('equityHistoryHint')}</span>
        </footer>
      </div>
    </main>
  );
}

function PanelTitle({ title, note }: { title: string; note?: string }) {
  return <div className={styles.panelTitle}><h2>{title}</h2>{note ? <span>{note}</span> : null}</div>;
}

function Metric({ label, value, tone }: { label: string; value: string; tone?: number }) {
  return <div className={styles.metric}><span>{label}</span><strong className={tone === undefined ? undefined : toneClass(tone)}>{value}</strong></div>;
}

function SideBadge({ side }: { side: 'long' | 'short' }) {
  return <span className={`${styles.side} ${side === 'short' ? styles.short : styles.long}`}>{side}</span>;
}

function EmptyRow({ children }: { children: React.ReactNode }) { return <div className={styles.none}>{children}</div>; }

function EquityChart({ history }: { history: AiTraderMonitorSnapshot['equityHistory'] }) {
  const ui = useTranslations('interfaceLabels');
  const chart = useMemo(() => chartPoints(history), [history]);
  if (!chart) return <div className={styles.chartEmpty}>{ui('equitySamplingHint')}</div>;
  return (
    <div className={styles.chart}>
      <div className={styles.chartStats}><span>{ui('chartStart')} <strong>{money(chart.first)}</strong></span><span>{ui('chartNow')} <strong>{money(chart.last)}</strong></span><span className={toneClass(chart.last - chart.first)}>{signedMoney(chart.last - chart.first)}</span></div>
      <svg viewBox="0 0 640 172" preserveAspectRatio="none" role="img" aria-label={ui('accountEquityHistory')}>
        <defs><linearGradient id="equityFill" x1="0" x2="0" y1="0" y2="1"><stop offset="0%" stopColor="#31f58c" stopOpacity=".28" /><stop offset="100%" stopColor="#31f58c" stopOpacity="0" /></linearGradient></defs>
        <path className={styles.chartGrid} d="M0 28H640M0 86H640M0 144H640" />
        <path className={styles.chartArea} d={chart.area} />
        <polyline className={styles.chartLine} points={chart.points} />
      </svg>
      <div className={styles.chartAxis}><span>{formatChartTime(history[0]?.timestamp)}</span><span>{formatChartTime(history.at(-1)?.timestamp)}</span></div>
    </div>
  );
}

function chartPoints(history: AiTraderMonitorSnapshot['equityHistory']) {
  if (history.length < 2) return null;
  const values = history.map((sample) => sample.value);
  const min = Math.min(...values);
  const max = Math.max(...values);
  const spread = max - min || Math.max(Math.abs(max) * 0.01, 1);
  const points = history.map((sample, index) => {
    const x = (index / (history.length - 1)) * 640;
    const y = 154 - ((sample.value - min) / spread) * 132;
    return `${x.toFixed(2)},${y.toFixed(2)}`;
  }).join(' ');
  return { points, area: `M0,172 L${points.replace(/ /g, ' L')} L640,172 Z`, first: values[0], last: values.at(-1) ?? values[0] };
}

function monitorFreshness(snapshot: AiTraderMonitorSnapshot | undefined): Freshness {
  if (!snapshot?.configured) return { kind: 'not_connected', label: 'NOT CONNECTED' };
  const timestamps = [snapshot.lastRefreshedAt, snapshot.socket.lastMessageAt]
    .map((value) => Date.parse(value || ''))
    .filter(Number.isFinite);
  if (!timestamps.length) return { kind: 'starting', label: 'STARTING' };
  const latest = Math.max(...timestamps);
  if (Date.now() - latest > 45_000) return { kind: 'stale', label: 'STALE DATA' };
  return { kind: 'live', label: 'LIVE' };
}

function money(value: number | null | undefined, currency = 'USDC') {
  if (value === null || value === undefined) return '—';
  const formatted = new Intl.NumberFormat('en-US', { maximumFractionDigits: 2 }).format(value);
  return currency === 'USDC' ? `$${formatted}` : `${formatted} ${currency}`;
}

function signedMoney(value: number) { return `${value >= 0 ? '+' : ''}${money(value)}`; }
function number(value: number) { return new Intl.NumberFormat('en-US', { maximumFractionDigits: 5 }).format(value); }
function percent(value: number | null) { return value === null ? '—' : `${value >= 0 ? '+' : ''}${value.toFixed(2)}%`; }
function compactSymbol(value: string) { return value.replace('/USDC:USDC', ''); }
function humanize(value: string) { return value.replace(/_/g, ' ').toUpperCase(); }
function toneClass(value: number | null | undefined) { return (value ?? 0) > 0 ? styles.positive : (value ?? 0) < 0 ? styles.negative : styles.neutral; }
function formatDate(value: string | null) { return value ? new Intl.DateTimeFormat('en-US', { dateStyle: 'medium', timeStyle: 'medium' }).format(new Date(value)) : '—'; }
function formatChartTime(value: string | undefined) { return value ? new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }).format(new Date(value)) : '—'; }
function age(value: string | null) {
  if (!value) return '—';
  const seconds = Math.max(0, Math.floor((Date.now() - Date.parse(value)) / 1_000));
  if (seconds < 60) return `${seconds}s ago`;
  if (seconds < 3_600) return `${Math.floor(seconds / 60)}m ago`;
  if (seconds < 86_400) return `${Math.floor(seconds / 3_600)}h ago`;
  return `${Math.floor(seconds / 86_400)}d ago`;
}
function winRate(wins: number, losses: number) { const total = wins + losses; return total ? `${((wins / total) * 100).toFixed(0)}%` : '—'; }
function liquidationDistance(mark: number | null, liquidation: number | null) {
  if (mark === null || liquidation === null || mark === 0) return '—';
  return `${(Math.abs(mark - liquidation) / Math.abs(mark) * 100).toFixed(1)}% away`;
}
