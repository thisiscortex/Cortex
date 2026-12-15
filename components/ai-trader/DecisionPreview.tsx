'use client';

import { useTranslations } from 'next-intl';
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
  const ui = useTranslations('interfaceLabels');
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
      <div className={styles.sectionHeading}><div><span className={styles.eyebrow}>{ui('boundedResult')}</span><h2>{ui('decisionPreview')}</h2></div><span className={analysis.status === 'hold' ? styles.warningBadge : styles.readyBadge}>{analysis.status}</span></div>
      {analysis.status === 'hold' ? <div className={styles.hold}><strong>{ui('holdDecision')} {analysis.code}</strong><p>{analysis.message}</p></div> : <>
        <p className={styles.copy}>{analysis.provider} · {analysis.model} · {analysisExpired ? ui('snapshotExpiredAnalyzeAgain') : ui('snapshotExpiresValue', { value: new Date(analysis.expiresAt).toLocaleTimeString() })}</p>
        <div className={styles.decisions}>{analysis.decisions.map((decision) => <article key={decision.symbol} className={styles.decision}>
          <div><strong>{decision.symbol}</strong><span className={decision.action === 'hold' ? styles.mutedBadge : styles.readyBadge}>{decision.action.replaceAll('_', ' ')}</span></div>
          <p>{decision.rationale}</p><small>{ui('confidence')} {decision.confidence}%{decision.action !== 'hold' ? ui('requestedValueOtherSLThirdTPFourth', { value: decision.requestedNotionalPct, other: decision.requestedLeverage, third: decision.stopLossPrice, fourth: decision.takeProfitPrice }) : ''}</small>
        </article>)}</div>
        {mode === 'confirm_each_trade' && !prepared && <button className={styles.secondaryButton} disabled={analysisExpired || busy !== null || analysis.decisions.every((row) => row.action === 'hold')} onClick={onPrepare}>{ui('prepareDeterministicPlan')}</button>}
        {prepared && <div className={styles.prepared}>
          <strong>{ui('preparedPlan')} {prepared.planDigest}</strong><p>{ui('reviewOnlyTokenExpires')} {new Date(prepared.expiresAt).toLocaleTimeString()}.</p>
          {prepared.decisions.map((row) => <p key={row.symbol}>{row.symbol}: {row.side} · ${row.normalizedNotionalUsd} {ui('normalizedFrom')}{row.requestedNotionalUsd} · {row.leverage}×</p>)}
          <button className={styles.dangerButton} disabled={planExpired || busy !== null} onClick={onExecute}>{planExpired ? ui('planExpired') : busy === 'execute' ? ui('submitting') : ui('executeRealTrades')}</button>
        </div>}
      </>}
      {execution && <div className={execution.state === 'acknowledged' ? styles.successBox : styles.warningBox}><strong>{execution.state.replaceAll('_', ' ')}</strong><p>{execution.message || ui('exchangeReceipt')}</p></div>}
    </section>
  );
}
