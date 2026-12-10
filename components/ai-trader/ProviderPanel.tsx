'use client';

import type { AiTraderConfig, ProviderReadiness, ProviderTestResult, StrictModelCatalog } from './types';
import styles from './ai-trader.module.css';

interface Props {
  config: AiTraderConfig;
  providers: ProviderReadiness[];
  catalog: StrictModelCatalog | null;
  testResult: ProviderTestResult | null;
  busy: string | null;
  enabled: boolean;
  onSelect(provider: ProviderReadiness['provider']): void;
  onCatalogRefresh(): void;
  onSave(patch: Record<string, unknown>): void;
  onTest(): void;
}

export function ProviderPanel({ config, providers, catalog, testResult, busy, enabled, onSelect, onCatalogRefresh, onSave, onTest }: Props) {
  const selected = providers.find((row) => row.provider === config.provider) || null;
  const model = config.selectedModel || '';
  const modelRow = catalog?.models.find((row) => row.value === model);
  return (
    <section className={styles.card}>
      <div className={styles.sectionHeading}>
        <div><span className={styles.eyebrow}>Cortex model</span><h2>Provider inference</h2></div>
        <button className={styles.secondaryButton} onClick={onCatalogRefresh} disabled={!enabled || busy !== null}>Refresh readiness</button>
      </div>
      <p className={styles.copy}>Uses an authenticated Cortex provider CLI. There is no AI API-key field and no hidden continuation or tool call.</p>
      {!enabled && <p className={styles.error}>Provider inference is disabled by the Cortex rollout gate. Exchange/MCP compatibility controls remain available.</p>}
      {enabled && providers.length === 0 && (
        <p className={styles.copy}>{busy === 'readiness' ? 'Checking authenticated provider CLIs…' : 'Provider readiness has not been checked yet.'}</p>
      )}
      <div className={styles.providerGrid}>
        {providers.map((row) => (
          <button
            key={row.provider}
            className={`${styles.providerCard} ${row.provider === config.provider ? styles.selected : ''}`}
            disabled={!enabled || row.provider === 'antigravity' || !row.authenticated || row.catalogState !== 'live' || busy !== null}
            onClick={() => onSelect(row.provider)}
          >
            <strong>{row.label}</strong><span className={styles.status} data-state={row.state}>{row.state.replaceAll('_', ' ')}</span>
            <small>{row.message || `${row.modelCount || 0} live model(s) · ${row.version || 'version unknown'}`}</small>
          </button>
        ))}
      </div>
      {selected && selected.provider !== 'antigravity' && (
        <div className={styles.formGrid}>
          <label>Live model
            <select value={model} onChange={(event) => {
              const next = catalog?.models.find((row) => row.value === event.target.value);
              onSave({ model: event.target.value, reasoning: next?.defaultReasoning || 'medium' });
            }} disabled={!catalog || busy !== null}>
              <option value="">Select a live model</option>
              {catalog?.models.map((row) => <option key={row.value} value={row.value} disabled={row.disabled}>{row.label}</option>)}
            </select>
          </label>
          <label>Reasoning
            <select value={config.selectedReasoning || ''} onChange={(event) => onSave({ reasoning: event.target.value })} disabled={!modelRow?.reasoningLevels.length || busy !== null}>
              {!modelRow?.reasoningLevels.length && <option value="">Provider-defined</option>}
              {modelRow?.reasoningLevels.map((level) => <option key={level} value={level}>{level}</option>)}
            </select>
          </label>
          <label>Timeout
            <select value={config.timeoutMs} onChange={(event) => onSave({ timeoutMs: Number(event.target.value) })} disabled={busy !== null}>
              <option value={30000}>30 seconds</option><option value={60000}>60 seconds</option><option value={90000}>90 seconds</option><option value={180000}>180 seconds</option>
            </select>
          </label>
          <div className={styles.actionField}><button className={styles.secondaryButton} disabled={!model || busy !== null} onClick={onTest}>{busy === 'test' ? 'Testing…' : 'Test one-shot output'}</button></div>
        </div>
      )}
      {!config.providerDisclosureAcceptedAt && (
        <label className={styles.disclosure}>
          <input type="checkbox" disabled={!enabled || busy !== null} onChange={(event) => event.target.checked && onSave({ acceptDisclosure: true })} />
          Send the selected symbols, sanitized Hyperliquid balance/positions/orders, risk limits, and optional chart images or raw OHLCV bars to the selected provider CLI for this analysis.
        </label>
      )}
      {testResult && <p className={testResult.status === 'ok' ? styles.success : styles.error}>{testResult.message} ({testResult.latencyMs} ms)</p>}
    </section>
  );
}
