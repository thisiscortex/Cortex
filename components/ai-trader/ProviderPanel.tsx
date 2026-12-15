'use client';

import { useTranslations } from 'next-intl';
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
  const ui = useTranslations('interfaceLabels');
  const selected = providers.find((row) => row.provider === config.provider) || null;
  const model = config.selectedModel || '';
  const modelRow = catalog?.models.find((row) => row.value === model);
  return (
    <section className={styles.card}>
      <div className={styles.sectionHeading}>
        <div><span className={styles.eyebrow}>{ui('cortexModel')}</span><h2>{ui('providerInference')}</h2></div>
        <button className={styles.secondaryButton} onClick={onCatalogRefresh} disabled={!enabled || busy !== null}>{ui('refreshReadiness')}</button>
      </div>
      <p className={styles.copy}>{ui('providerCliHint')}</p>
      {!enabled && <p className={styles.error}>{ui('inferenceDisabled')}</p>}
      {enabled && providers.length === 0 && (
        <p className={styles.copy}>{busy === 'readiness' ? ui('checkingAuthenticatedProviderCLIs') : ui('providerReadinessHasNotBeenCheckedYet')}</p>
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
            <small>{row.message || ui('liveModelCount', { value: row.modelCount || 0, other: row.version || ui('versionUnknown') })}</small>
          </button>
        ))}
      </div>
      {selected && selected.provider !== 'antigravity' && (
        <div className={styles.formGrid}>
          <label>{ui('liveModel')}
            <select value={model} onChange={(event) => {
              const next = catalog?.models.find((row) => row.value === event.target.value);
              onSave({ model: event.target.value, reasoning: next?.defaultReasoning || 'medium' });
            }} disabled={!catalog || busy !== null}>
              <option value="">{ui('selectALiveModel')}</option>
              {catalog?.models.map((row) => <option key={row.value} value={row.value} disabled={row.disabled}>{row.label}</option>)}
            </select>
          </label>
          <label>{ui('reasoning')}
            <select value={config.selectedReasoning || ''} onChange={(event) => onSave({ reasoning: event.target.value })} disabled={!modelRow?.reasoningLevels.length || busy !== null}>
              {!modelRow?.reasoningLevels.length && <option value="">{ui('providerDefined')}</option>}
              {modelRow?.reasoningLevels.map((level) => <option key={level} value={level}>{level}</option>)}
            </select>
          </label>
          <label>{ui('timeout')}
            <select value={config.timeoutMs} onChange={(event) => onSave({ timeoutMs: Number(event.target.value) })} disabled={busy !== null}>
              <option value={30000}>{ui('timeout30s')}</option><option value={60000}>{ui('timeout60s')}</option><option value={90000}>{ui('timeout90s')}</option><option value={180000}>{ui('timeout180s')}</option>
            </select>
          </label>
          <div className={styles.actionField}><button className={styles.secondaryButton} disabled={!model || busy !== null} onClick={onTest}>{busy === 'test' ? ui('testing') : ui('testOneShotOutput')}</button></div>
        </div>
      )}
      {!config.providerDisclosureAcceptedAt && (
        <label className={styles.disclosure}>
          <input type="checkbox" disabled={!enabled || busy !== null} onChange={(event) => event.target.checked && onSave({ acceptDisclosure: true })} />
          {ui('analysisConsent')}
        </label>
      )}
      {testResult && <p className={testResult.status === 'ok' ? styles.success : styles.error}>{testResult.message} ({testResult.latencyMs} ms)</p>}
    </section>
  );
}
