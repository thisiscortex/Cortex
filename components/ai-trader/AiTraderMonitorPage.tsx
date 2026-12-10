'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import type { AiTraderMonitorSnapshot } from '@/lib/ai-trader-monitor';
import styles from './ai-trader-monitor.module.css';

type MonitorResponse = { snapshot: AiTraderMonitorSnapshot; writtenAt: string | null };
type Freshness = { kind: 'live' | 'stale' | 'starting' | 'not_connected'; label: string };

export default function AiTraderMonitorPage() {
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
            <h1>Account monitor</h1>
            <div className={styles.identityLine}>
              <span>{snapshot?.address || 'ACCOUNT NOT CONNECTED'}</span>
              <span>{snapshot?.network || 'mainnet'}</span>
              <span>{snapshot ? humanize(snapshot.accountMode) : 'account state'}</span>
              <span className={styles.readOnly}>READ ONLY</span>
            </div>
          </div>
          <div className={styles.headerActions}>
            <span className={`${styles.status} ${styles[freshness.kind]}`} aria-live="polite"><i />{freshness.label}</span>
            <button type="button" className={styles.refresh} onClick={() => void refresh()} disabled={loading}>
              {loading ? 'REFRESHING' : 'REFRESH'}
            </button>
          </div>
        </header>

        {error ? <div className={styles.error} role="alert">{error}</div> : null}

        {!snapshot ? (
          <section className={styles.empty}><p>Loading AI Trader’s Hyperliquid account…</p></section>
        ) : !snapshot.configured ? (
          <section className={styles.empty}>
            <p className={styles.emptyKicker}>AI TRADER ACCOUNT</p>
            <h2>Connect Hyperliquid in AI Trader</h2>
            <p>This monitor reads only the account configured in AI Trader. It is separate from Dopamine Trading and has no trading controls.</p>
          </section>
        ) : (
          <>
            <section className={styles.metrics} aria-label="Account totals">
              <Metric label="Account equity" value={money(snapshot.balance?.total)} />
              <Metric label="Available" value={money(snapshot.balance?.free)} />
              <Metric label="Margin used" value={money(snapshot.balance?.used)} />
              <Metric label="Unrealized PnL" value={signedMoney(unrealizedPnl)} tone={unrealizedPnl} />
              <Metric label="Open positions" value={String(snapshot.positions.length)} />
              <Metric label="Open orders" value={String(snapshot.openOrders.length)} />
            </section>

            <section className={styles.overviewGrid}>
              <article className={styles.panel}>
                <PanelTitle title="Account state" note={snapshot.balanceSource === 'spotClearinghouseState' ? 'UNIFIED COLLATERAL' : 'PERPETUAL ACCOUNT'} />
                <dl className={styles.stateList}>
                  <div><dt>Collateral</dt><dd>{money(snapshot.collateral?.total, snapshot.collateral?.token || 'USDC')}</dd></div>
                  <div><dt>Collateral available</dt><dd>{money(snapshot.collateral?.available, snapshot.collateral?.token || 'USDC')}</dd></div>
                  <div><dt>HTTP account refresh</dt><dd>{formatDate(snapshot.lastRefreshedAt)}</dd></div>
                  <div><dt>WebSocket update</dt><dd>{formatDate(snapshot.socket.lastMessageAt)}</dd></div>
                  <div><dt>Closed fills synced</dt><dd>{formatDate(snapshot.lastFillsUpdatedAt)}</dd></div>
                  <div><dt>Socket</dt><dd className={styles.socketValue}>{humanize(snapshot.socket.phase)}</dd></div>
                </dl>
              </article>
              <article className={`${styles.panel} ${styles.equityPanel}`}>
                <PanelTitle title="Equity history" note="24H · 60S SAMPLES" />
                <EquityChart history={snapshot.equityHistory} />
              </article>
            </section>

            <section className={styles.panel}>
              <PanelTitle title="Open positions" note={`${snapshot.positions.length} ACTIVE`} />
              {snapshot.positions.length ? (
                <div className={styles.tableWrap}>
                  <table>
                    <thead><tr><th>Market</th><th>Side</th><th>Size</th><th>Entry</th><th>Mark</th><th>Notional</th><th>Leverage</th><th>Unrealized PnL</th><th>ROE</th><th>Liquidation</th></tr></thead>
                    <tbody>{snapshot.positions.map((position) => (
                      <tr key={`${position.symbol}:${position.side}`}>
                        <td><strong>{compactSymbol(position.symbol)}</strong><small>{position.marginMode || (position.isolated ? 'isolated' : 'cross')}</small></td>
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
              ) : <EmptyRow>No open positions.</EmptyRow>}
            </section>

            <section className={styles.panel}>
              <PanelTitle title="Open orders" note={`${snapshot.openOrders.length} PENDING`} />
              {snapshot.openOrders.length ? (
                <div className={styles.tableWrap}>
                  <table>
                    <thead><tr><th>Market</th><th>Side</th><th>Type</th><th>Amount</th><th>Price</th><th>Filled</th><th>Reduce only</th><th>Created</th></tr></thead>
                    <tbody>{snapshot.openOrders.map((order) => (
                      <tr key={order.id}>
                        <td><strong>{compactSymbol(order.symbol)}</strong><small>#{order.id}</small></td>
                        <td><SideBadge side={order.side === 'sell' ? 'short' : 'long'} /></td>
                        <td>{humanize(order.type)}</td><td>{number(order.amount)}</td><td>{money(order.price)}</td><td>{number(order.filled)}</td>
                        <td>{order.reduceOnly ? 'YES' : '—'}</td><td>{age(order.timestamp)}</td>
                      </tr>
                    ))}</tbody>
                  </table>
                </div>
              ) : <EmptyRow>No open orders.</EmptyRow>}
            </section>

            <section className={styles.lowerGrid}>
              <article className={styles.panel}>
                <PanelTitle title="Recent closed fills" note={snapshot.lastFillsUpdatedAt ? `SYNCED ${age(snapshot.lastFillsUpdatedAt)}` : 'NO FILL SYNC YET'} />
                {snapshot.recentClosedFills.length ? (
                  <div className={styles.tableWrap}>
                    <table>
                      <thead><tr><th>Market</th><th>Side</th><th>Size</th><th>Price</th><th>Net PnL</th><th>Closed</th></tr></thead>
                      <tbody>{snapshot.recentClosedFills.map((fill) => (
                        <tr key={fill.id}>
                          <td><strong>{compactSymbol(fill.symbol)}</strong><small>fee {money(fill.fee)}</small></td>
                          <td><SideBadge side={fill.side === 'sell' ? 'short' : 'long'} /></td>
                          <td>{number(fill.amount)}</td><td>{money(fill.price)}</td>
                          <td className={toneClass(fill.netPnl)}>{signedMoney(fill.netPnl)}</td><td>{age(fill.timestamp)}</td>
                        </tr>
                      ))}</tbody>
                    </table>
                  </div>
                ) : <EmptyRow>Closed fills will appear after AI Trader syncs the account.</EmptyRow>}
              </article>
              <article className={styles.panel}>
                <PanelTitle title="Coin performance" note="NET OF FEES" />
                {snapshot.coinStats.length ? (
                  <div className={styles.tableWrap}>
                    <table>
                      <thead><tr><th>Market</th><th>Trades</th><th>W / L</th><th>Win rate</th><th>Net PnL</th></tr></thead>
                      <tbody>{snapshot.coinStats.map((stat) => (
                        <tr key={stat.symbol}>
                          <td><strong>{compactSymbol(stat.symbol)}</strong></td><td>{stat.trades}</td><td>{stat.wins} / {stat.losses}</td>
                          <td>{winRate(stat.wins, stat.losses)}</td><td className={toneClass(stat.netPnl)}>{signedMoney(stat.netPnl)}</td>
                        </tr>
                      ))}</tbody>
                    </table>
                  </div>
                ) : <EmptyRow>Coin statistics appear when closed fills are available.</EmptyRow>}
              </article>
            </section>
          </>
        )}
        <footer className={styles.footer}>
          <span>AI TRADER ACCOUNT ONLY · NO TRADING CONTROLS</span>
          <span>{snapshot?.lastError ? `RUNTIME NOTE: ${snapshot.lastError}` : 'Equity history begins when the AI Trader runtime starts and retains up to 24 hours.'}</span>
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
  const chart = useMemo(() => chartPoints(history), [history]);
  if (!chart) return <div className={styles.chartEmpty}>Building the 24-hour equity curve. Samples are recorded once per minute while AI Trader is running.</div>;
  return (
    <div className={styles.chart}>
      <div className={styles.chartStats}><span>START <strong>{money(chart.first)}</strong></span><span>NOW <strong>{money(chart.last)}</strong></span><span className={toneClass(chart.last - chart.first)}>{signedMoney(chart.last - chart.first)}</span></div>
      <svg viewBox="0 0 640 172" preserveAspectRatio="none" role="img" aria-label="Account equity history">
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
