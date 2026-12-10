'use client';

import { useEffect, useState } from 'react';
import type { AiTraderAnalysisResult, PreparedPlan, TradeExecutionResult } from './types';
import styles from './ai-trader.module.css';

interface Props {
  analysis: AiTraderAnalysisResult | null;
  prepared: PreparedPlan | null;
  execution: TradeExecutionResult | null;
  mode: 'analysis_only' | 'confirm_each_trade';
  busy: string | null;
  onPrepare(): void;
  onExecute(): void;
}

export function DecisionPreview({ analysis, prepared, execution, mode, busy, onPrepare, onExecute }: Props) {
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, []);
  if (!analysis) return null;
  const analysisExpired = analysis.status === 'decision' && Date.parse(analysis.expiresAt) <= now;
  const planExpired = prepared ? Date.parse(prepared.expiresAt) <= now : false;
  return (
    <section className={styles.card}>
      <div className={styles.sectionHeading}><div><span className={styles.eyebrow}>Bounded result</span><h2>Decision preview</h2></div><span className={analysis.status === 'hold' ? styles.warningBadge : styles.readyBadge}>{analysis.status}</span></div>
      {analysis.status === 'hold' ? <div className={styles.hold}><strong>HOLD · {analysis.code}</strong><p>{analysis.message}</p></div> : <>
        <p className={styles.copy}>{analysis.provider} · {analysis.model} · {analysisExpired ? 'snapshot expired — analyze again' : `snapshot expires ${new Date(analysis.expiresAt).toLocaleTimeString()}`}</p>
        <div className={styles.decisions}>{analysis.decisions.map((decision) => <article key={decision.symbol} className={styles.decision}>
          <div><strong>{decision.symbol}</strong><span className={decision.action === 'hold' ? styles.mutedBadge : styles.readyBadge}>{decision.action.replaceAll('_', ' ')}</span></div>
          <p>{decision.rationale}</p><small>Confidence {decision.confidence}%{decision.action !== 'hold' ? ` · requested ${decision.requestedNotionalPct}% · ${decision.requestedLeverage}× · SL ${decision.stopLossPrice} · TP ${decision.takeProfitPrice}` : ''}</small>
        </article>)}</div>
        {mode === 'confirm_each_trade' && !prepared && <button className={styles.secondaryButton} disabled={analysisExpired || busy !== null || analysis.decisions.every((row) => row.action === 'hold')} onClick={onPrepare}>Prepare deterministic plan</button>}
        {prepared && <div className={styles.prepared}>
          <strong>Prepared plan {prepared.planDigest}</strong><p>Review-only token expires {new Date(prepared.expiresAt).toLocaleTimeString()}.</p>
          {prepared.decisions.map((row) => <p key={row.symbol}>{row.symbol}: {row.side} · ${row.normalizedNotionalUsd} normalized from ${row.requestedNotionalUsd} · {row.leverage}×</p>)}
          <button className={styles.dangerButton} disabled={planExpired || busy !== null} onClick={onExecute}>{planExpired ? 'Plan expired' : busy === 'execute' ? 'Submitting…' : 'Execute real trades…'}</button>
        </div>}
      </>}
      {execution && <div className={execution.state === 'acknowledged' ? styles.successBox : styles.warningBox}><strong>{execution.state.replaceAll('_', ' ')}</strong><p>{execution.message || 'The native worker returned exchange acknowledgement and current readback.'}</p></div>}
    </section>
  );
}
