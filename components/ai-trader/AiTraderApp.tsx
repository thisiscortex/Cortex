'use client';

import { useTranslations } from 'next-intl';
import { useEffect, useRef, useState } from 'react';
import { DecisionPreview } from './DecisionPreview';
import { HyperliquidConnection } from './HyperliquidConnection';
import { ProviderPanel } from './ProviderPanel';
import { TradingSetup } from './TradingSetup';
import type {
  AiTraderAnalysisResult,
  AiTraderConfig,
  HyperliquidConnectionStatus,
  PreparedPlan,
  ProviderReadiness,
  ProviderTestResult,
  RiskPolicy,
  StrictModelCatalog,
  TradeExecutionResult,
} from './types';
import { useAiTraderBridge } from './useAiTraderBridge';
import styles from './ai-trader.module.css';

type OperationKind = 'catalog' | 'readiness' | 'config' | 'test' | 'connect' | 'disconnect' | 'analysis' | 'prepare' | 'execute';

const DEFAULT_RISK: RiskPolicy = {
  minimumConfidence: 60,
  maxLeverage: 5,
  maxNotionalUsdPerSymbol: 100,
  maxTotalNotionalUsd: 250,
  maxPositionPctOfFreeBalance: 5,
  maxSlippageBps: 50,
  orderType: 'market',
};

export default function AiTraderApp() {
  const ui = useTranslations('interfaceLabels');
  const { state, reload } = useAiTraderBridge();
  if (state.phase === 'loading') return <main className={styles.center}><div className={styles.spinner} /><p>{ui('startingPrivateAITraderRuntime')}</p></main>;
  if (state.phase === 'error') return <main className={styles.center}><h1>{ui('traderUnavailable')}</h1><p>{state.message}</p><button className={styles.primaryButton} onClick={() => void reload()}>{ui('retry')}</button></main>;
  return <ReadyApp key={state.requestId} initial={state.value} />;
}

function ReadyApp({ initial }: { initial: Awaited<ReturnType<NonNullable<Window['cortexAiTrader']>['getBootstrap']>> }) {
  const ui = useTranslations('interfaceLabels');
  const bridge = window.cortexAiTrader!;
  const [config, setConfig] = useState<AiTraderConfig>(initial.config);
  const [providers, setProviders] = useState<ProviderReadiness[]>(initial.providers);
  const [connection, setConnection] = useState<HyperliquidConnectionStatus>(initial.connection);
  const [catalog, setCatalog] = useState<StrictModelCatalog | null>(null);
  const [testResult, setTestResult] = useState<ProviderTestResult | null>(null);
  const [symbols, setSymbols] = useState<string[]>(initial.worker.selectedSymbols?.filter((row) => initial.connection.supportedPairs.includes(row)).slice(0, 8) || []);
  const [risk, setRisk] = useState<RiskPolicy>(initial.worker.riskPolicy || DEFAULT_RISK);
  const [analysis, setAnalysis] = useState<AiTraderAnalysisResult | null>(null);
  const [prepared, setPrepared] = useState<PreparedPlan | null>(null);
  const [execution, setExecution] = useState<TradeExecutionResult | null>(null);
  const [busy, setBusy] = useState<Partial<Record<OperationKind, boolean>>>({});
  const [error, setError] = useState<string | null>(null);
  const operationSequence = useRef<Partial<Record<OperationKind, number>>>({});

  const run = async <T,>(kind: OperationKind, task: () => Promise<T>): Promise<T | null> => {
    const requestId = (operationSequence.current[kind] || 0) + 1;
    operationSequence.current[kind] = requestId;
    setBusy((current) => ({ ...current, [kind]: true }));
    setError(null);
    try {
      const value = await task();
      return operationSequence.current[kind] === requestId ? value : null;
    } catch (failure) {
      if (operationSequence.current[kind] === requestId) {
        setError(failure instanceof Error ? failure.message : 'AI Trader operation failed.');
      }
      return null;
    } finally {
      if (operationSequence.current[kind] === requestId) {
        setBusy((current) => {
          const next = { ...current };
          delete next[kind];
          return next;
        });
      }
    }
  };

  const loadCatalog = async (provider = config.provider, force = false) => {
    if (!provider || provider === 'antigravity') { setCatalog(null); return; }
    const next = await run('catalog', () => bridge.listModels(provider, { force }));
    if (next) setCatalog(next);
  };

  useEffect(() => { void refreshProviders(false); }, []);
  useEffect(() => bridge.onStatus((event) => {
    if (event.phase === 'error' && event.message) setError(event.message);
  }), [bridge]);

  useEffect(() => {
    let cancelled = false;
    const refreshConnection = async () => {
      try {
        const next = await bridge.getHyperliquidStatus();
        if (!cancelled) setConnection(next);
      } catch {}
    };
    void refreshConnection();
    const timer = setInterval(() => { void refreshConnection(); }, 10_000);
    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, [bridge]);

  const saveConfig = async (patch: Record<string, unknown>) => {
    const next = await run('config', () => bridge.updateConfig(patch));
    if (next) { setConfig(next); setTestResult(null); setAnalysis(null); setPrepared(null); setExecution(null); }
    return next;
  };

  const selectProvider = async (provider: ProviderReadiness['provider']) => {
    const next = await saveConfig({ inferenceSource: 'cortex_cli', provider });
    if (!next) return;
    setCatalog(null);
    setTestResult(null);
    const models = await run('catalog', () => bridge.listModels(provider, { force: true }));
    if (!models || models.provider !== provider) return;
    setCatalog(models);
    if (!next.selectedModel && models.models[0]) {
      await saveConfig({ model: models.models[0].value, reasoning: models.models[0].defaultReasoning });
    }
  };

  const refreshProviders = async (force = true) => {
    const next = await run('readiness', () => bridge.listProviders({ force }));
    if (!next) return;
    setProviders(next);
    await loadCatalog(config.provider, true);
  };

  const analyze = async () => {
    setAnalysis(null); setPrepared(null); setExecution(null);
    const result = await run('analysis', async () => {
      await bridge.setCoins({
        symbols,
        openCharts: config.includeCharts || (config.includeOhlcv && config.ohlcvSource === 'tradingview_mcp'),
      });
      await bridge.updateRiskPolicy(risk);
      return bridge.analyze({ symbols });
    });
    if (result) setAnalysis(result);
  };

  const stopInference = async () => {
    for (const kind of ['analysis', 'test'] as const) {
      operationSequence.current[kind] = (operationSequence.current[kind] || 0) + 1;
    }
    setBusy((current) => {
      const next = { ...current };
      delete next.analysis;
      delete next.test;
      return next;
    });
    setAnalysis(null);
    setPrepared(null);
    try { await bridge.stop(); }
    catch (failure) { setError(failure instanceof Error ? failure.message : 'AI Trader could not stop the provider operation.'); }
  };

  const providerBusy = busy.test ? 'test' : busy.readiness ? 'readiness' : busy.catalog ? 'catalog' : busy.config ? 'config' : null;
  const planBusy = busy.execute ? 'execute' : busy.prepare ? 'prepare' : busy.analysis ? 'analysis' : null;
  const exchangeBusy = Boolean(busy.connect || busy.disconnect);
  const setupBusy = Boolean(busy.analysis || busy.prepare || busy.execute || busy.connect || busy.disconnect || busy.config);
  const inferenceBusy = Boolean(busy.analysis || busy.test);
  const executionAvailable = initial.product.executionEnabled && (connection.network !== 'mainnet' || initial.product.mainnetEnabled);

  return (
    <main className={styles.app}>
      <header className={styles.header}>
        <div><span className={styles.eyebrow}>{ui('cortexNativeApp')}</span><h1>AI Trader</h1><p>{ui('analysisModeHint')}</p></div>
        <div className={styles.headerActions}>
          <span className={connection.network === 'testnet' ? styles.readyBadge : styles.warningBadge}>{connection.network}</span>
          <span className={executionAvailable && config.executionMode === 'confirm_each_trade' ? styles.warningBadge : styles.mutedBadge}>{executionAvailable ? config.executionMode.replaceAll('_', ' ') : ui('executionGated')}</span>
          {inferenceBusy && <button className={styles.dangerButton} onClick={() => void stopInference()}>{ui('stop')}</button>}
        </div>
      </header>
      {error && <div className={styles.errorBanner}><span>{error}</span><button onClick={() => setError(null)}>{ui('dismiss')}</button></div>}
      <div className={styles.layout}>
        <div className={styles.column}>
          <ProviderPanel
            config={config} providers={providers} catalog={catalog} testResult={testResult} busy={providerBusy} enabled={initial.product.inferenceEnabled}
            onSelect={(provider) => void selectProvider(provider)}
            onCatalogRefresh={() => void refreshProviders()}
            onSave={(patch) => void saveConfig(patch)}
            onTest={() => void (async () => {
              if (!config.provider || !config.selectedModel) return;
              const next = await run('test', () => bridge.testProvider(config.provider!, config.selectedModel!));
              if (next) setTestResult(next);
            })()}
          />
          <HyperliquidConnection
            connection={connection} busy={exchangeBusy} mainnetEnabled={initial.product.mainnetEnabled}
            onConnect={async (input) => { const next = await run('connect', () => bridge.connectHyperliquid(input)); if (next) { setConnection(next); setSymbols([]); setAnalysis(null); setPrepared(null); return true; } return false; }}
            onDisconnect={async () => { const next = await run('disconnect', () => bridge.disconnectHyperliquid()); if (next && !next.cancelled) { setConnection(next); setSymbols([]); setAnalysis(null); setPrepared(null); return true; } return false; }}
          />
        </div>
        <div className={styles.column}>
          <TradingSetup
            pairs={connection.supportedPairs} selected={symbols} risk={risk} config={config}
            disabled={!connection.configured || setupBusy}
            inferenceEnabled={initial.product.inferenceEnabled}
            executionEnabled={initial.product.executionEnabled}
            mainnetEnabled={initial.product.mainnetEnabled}
            network={connection.network}
            onChangeSymbols={(value) => { setSymbols(value); setPrepared(null); setAnalysis(null); }}
            onChangeRisk={(value) => { setRisk(value); setAnalysis(null); setPrepared(null); }}
            onChangeConfig={(patch) => void saveConfig(patch)} onAnalyze={() => void analyze()}
          />
          <DecisionPreview
            analysis={analysis} prepared={prepared} execution={execution} mode={executionAvailable ? config.executionMode : 'analysis_only'} busy={planBusy}
            onPrepare={() => void (async () => {
              if (analysis?.status !== 'decision') return;
              const next = await run('prepare', () => bridge.prepare({ analysisId: analysis.analysisId }));
              if (next) setPrepared(next);
            })()}
            onExecute={() => {
              if (!prepared) return;
              const acknowledgement = window.prompt(ui('realOrderConfirmation', { value: prepared.network.toUpperCase(), other: prepared.planDigest }));
              if (acknowledgement !== 'EXECUTE_REAL_TRADES') return;
              void (async () => {
                const next = await run('execute', async () => ({
                  execution: await bridge.execute({ planToken: prepared.planToken, acknowledgement }),
                  connection: await bridge.getHyperliquidStatus(),
                }));
                if (!next) return;
                setExecution(next.execution);
                setPrepared(null);
                setConnection(next.connection);
              })();
            }}
          />
        </div>
      </div>
    </main>
  );
}
