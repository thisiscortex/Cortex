'use client';

import { useTranslations } from 'next-intl';
import { useMemo, useState } from 'react';
import type { AiTraderConfig, RiskPolicy } from './types';
import styles from './ai-trader.module.css';

interface Props {
  pairs: string[];
  selected: string[];
  risk: RiskPolicy;
  config: AiTraderConfig;
  disabled: boolean;
  inferenceEnabled: boolean;
  executionEnabled: boolean;
  mainnetEnabled: boolean;
  network: 'mainnet' | 'testnet';
  onChangeSymbols(value: string[]): void;
  onChangeRisk(value: RiskPolicy): void;
  onChangeConfig(patch: Record<string, unknown>): void;
  onAnalyze(): void;
}

export function TradingSetup({ pairs, selected, risk, config, disabled, inferenceEnabled, executionEnabled, mainnetEnabled, network, onChangeSymbols, onChangeRisk, onChangeConfig, onAnalyze }: Props) {
  const ui = useTranslations('interfaceLabels');
  const [query, setQuery] = useState('');
  const filtered = useMemo(() => pairs.filter((pair) => pair.toLowerCase().includes(query.toLowerCase())).slice(0, 80), [pairs, query]);
  const number = (field: keyof RiskPolicy, value: string) => onChangeRisk({ ...risk, [field]: Number(value) });
  return (
    <section className={styles.card}>
      <div className={styles.sectionHeading}><div><span className={styles.eyebrow}>{ui('deterministicControls')}</span><h2>{ui('coinsAndRiskPolicy')}</h2></div><span className={config.executionMode === 'analysis_only' ? styles.mutedBadge : styles.warningBadge}>{config.executionMode.replaceAll('_', ' ')}</span></div>
      <label>{ui('searchLivePairs')}<input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="BTC, ETH, SOL…" /></label>
      <div className={styles.coinGrid}>{filtered.map((pair) => {
        const active = selected.includes(pair);
        return <button key={pair} className={active ? styles.coinActive : styles.coin} disabled={disabled || (!active && selected.length >= 8)} onClick={() => onChangeSymbols(active ? selected.filter((row) => row !== pair) : [...selected, pair])}>{pair}</button>;
      })}</div>
      <div className={styles.formGrid}>
        <label>{ui('minimumConfidence')}<input type="number" min="0" max="100" value={risk.minimumConfidence} onChange={(event) => number('minimumConfidence', event.target.value)} /></label>
        <label>{ui('maximumLeverage')}<input type="number" min="1" max="100" value={risk.maxLeverage} onChange={(event) => number('maxLeverage', event.target.value)} /></label>
        <label>{ui('maxNotionalSymbolUSD')}<input type="number" min="1" value={risk.maxNotionalUsdPerSymbol} onChange={(event) => number('maxNotionalUsdPerSymbol', event.target.value)} /></label>
        <label>{ui('maxTotalNotionalUSD')}<input type="number" min="1" value={risk.maxTotalNotionalUsd} onChange={(event) => number('maxTotalNotionalUsd', event.target.value)} /></label>
        <label>{ui('maxOfFreeBalance')}<input type="number" min="0.1" max="100" step="0.1" value={risk.maxPositionPctOfFreeBalance} onChange={(event) => number('maxPositionPctOfFreeBalance', event.target.value)} /></label>
        <label>{ui('maxLimitDistanceBps')}<input type="number" min="0" value={risk.maxSlippageBps} onChange={(event) => number('maxSlippageBps', event.target.value)} /></label>
        <label>{ui('orderType')}<select value={risk.orderType} onChange={(event) => onChangeRisk({ ...risk, orderType: event.target.value as 'market' | 'limit' })}><option value="market">{ui('market')}</option><option value="limit">{ui('limit')}</option></select></label>
        <label>{ui('executionMode')}<select value={config.executionMode} onChange={(event) => {
          const mode = event.target.value;
          if (mode === 'confirm_each_trade' && !window.confirm(ui('realOrderConsent'))) return;
          onChangeConfig({ executionMode: mode });
        }}><option value="analysis_only">{ui('analysisOnly')}</option><option value="confirm_each_trade" disabled={!executionEnabled || (network === 'mainnet' && !mainnetEnabled)}>{ui('confirmEachTrade')}</option></select></label>
      </div>
      <div className={styles.checkGroup}>
        <label className={styles.check}><input type="checkbox" checked={config.includeCharts} onChange={(event) => onChangeConfig({ includeCharts: event.target.checked })} /> {ui('includeCurrentTradingViewChartImages')}</label>
        <label className={styles.check}><input type="checkbox" checked={config.includeOhlcv} onChange={(event) => onChangeConfig({ includeOhlcv: event.target.checked })} /> {ui('includeRawOHLCVBars')}</label>
        {config.includeOhlcv && (
          <label className={`${styles.check} ${styles.nestedCheck}`}>
            <input
              type="checkbox"
              checked={config.ohlcvSource === 'tradingview_mcp'}
              onChange={(event) => onChangeConfig({ ohlcvSource: event.target.checked ? 'tradingview_mcp' : 'hyperliquid' })}
            />
            {ui('useTradingViewMCPForRawOHLCVBars')}
          </label>
        )}
      </div>
      <div className={styles.buttonRow}><button className={styles.primaryButton} disabled={!inferenceEnabled || disabled || selected.length < 1 || !config.provider || !config.selectedModel || !config.providerDisclosureAcceptedAt} onClick={onAnalyze}>{ui('analyzeNow')}</button><span className={styles.copy}>{selected.length}{ui('selectionLimit')}</span></div>
    </section>
  );
}
