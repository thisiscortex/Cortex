'use client';

import { useEffect, useState } from 'react';
import { useTranslations } from 'next-intl';
import { type InstallableLocalModel, InstallableLocalRuntimeId, LOCAL_INSTALLABLE_MODELS } from '@/lib/local-llm-model-catalog';
import { Check, Cpu, Download, Info, Play, RefreshCw } from 'lucide-react';
import type { LocalLlmStatus, LocalRuntimeDiscovery, LocalRuntimeId } from './types';
import LocalRuntimeInstallProgressBar from './LocalRuntimeInstallProgressBar';
import LocalModelInstallProgressBar from './LocalModelInstallProgressBar';
import ModelsPanel from '../models/ModelsPanel';
import { usePlatformSupport } from '../platform-support/usePlatformSupport';
import {
  formatLocalRuntimeBytes,
  isActiveLocalModelInstallProgress,
  isActiveLocalRuntimeInstallProgress,
  isInstallableRuntimeId,
  isVisibleLocalRuntimeInstallProgress,
  localChatModelIds,
  localModelInstallCommandLabel,
  localModelInstallPlaceholder,
  localModelInstallProgressLabel,
  localModelProgressMatches,
  localRuntimeDetail,
  localRuntimeHasInstallableModel,
  localRuntimeInstallUrl,
  localRuntimeStateLabel,
} from './helpers';

const EMPTY_MODELS: readonly InstallableLocalModel[] = [];

export interface LocalLlmSetupCardProps {
  status: LocalLlmStatus | null;
  checking: boolean;
  baseUrl: string;
  apiKey: string;
  saving: boolean;
  error: string | null;
  startingRuntimeId: LocalRuntimeId | null;
  installPollingRuntimeId: LocalRuntimeId | null;
  installingModel: string | null;
  title?: string;
  embedded?: boolean;
  onBaseUrlChange: (value: string) => void;
  onApiKeyChange: (value: string) => void;
  onSave: () => void;
  onRefresh: () => void;
  onUseRuntime: (runtime: LocalRuntimeDiscovery) => void;
  onStartRuntime: (runtime: LocalRuntimeDiscovery) => void;
  onInstallRuntime: (runtime: LocalRuntimeDiscovery) => void;
  onInstallModel: (runtime: LocalRuntimeDiscovery, model: string) => void;
}

export default function LocalLlmSetupCard({
  status,
  checking,
  baseUrl,
  apiKey,
  saving,
  error,
  startingRuntimeId,
  installPollingRuntimeId,
  installingModel,
  title = 'Local LLM setup',
  embedded = false,
  onBaseUrlChange,
  onApiKeyChange,
  onSave,
  onRefresh,
  onUseRuntime,
  onStartRuntime,
  onInstallRuntime,
  onInstallModel,
}: LocalLlmSetupCardProps) {
  const ui = useTranslations('interfaceLabels');
  const t = useTranslations('localLlm');
  const platformReason = usePlatformSupport();


  const [selectedRuntimeId, setSelectedRuntimeId] = useState<InstallableLocalRuntimeId | null>(null);
  const [selectedModel, setSelectedModel] = useState(LOCAL_INSTALLABLE_MODELS.ollama[0]?.id || '');
  const [customModel, setCustomModel] = useState('');
  const detected = (status?.detected || []).filter((item) => item.baseUrl);
  const runtimes = (status?.runtimes || [])
    .filter((runtime) => runtime.runtimeId !== 'openai-compatible' || runtime.reachable);
  const selectableModelRuntimes = runtimes.filter((runtime): runtime is LocalRuntimeDiscovery & { runtimeId: InstallableLocalRuntimeId } =>
    isInstallableRuntimeId(runtime.runtimeId)
    && (runtime.installed || runtime.running || runtime.reachable || Boolean(runtime.modelFiles?.length))
  );
  const preferredModelRuntime = selectableModelRuntimes.find((runtime) => runtime.runtimeId === status?.settings?.runtimeId)
    || selectableModelRuntimes.find((runtime) => runtime.reachable && !localChatModelIds(runtime.models).length)
    || selectableModelRuntimes.find((runtime) => runtime.reachable)
    || selectableModelRuntimes[0];
  const selectedModelRuntime = selectableModelRuntimes.find((runtime) => runtime.runtimeId === selectedRuntimeId)
    || preferredModelRuntime;
  const modelChoices = selectedModelRuntime ? LOCAL_INSTALLABLE_MODELS[selectedModelRuntime.runtimeId] : EMPTY_MODELS;
  const modelToInstall = customModel.trim() || selectedModel;
  const selectedModelAlreadyInstalled = selectedModelRuntime
    ? localRuntimeHasInstallableModel(selectedModelRuntime, modelToInstall)
    : false;
  const visibleInstallingModel = installingModel;
  const activeModelProgress = selectedModelRuntime?.modelInstallProgress;
  const showModelProgress = Boolean(
    activeModelProgress
    && localModelProgressMatches(activeModelProgress, visibleInstallingModel || modelToInstall)
    && activeModelProgress.phase !== 'complete'
    && activeModelProgress.phase !== 'error'
    && (visibleInstallingModel || isActiveLocalModelInstallProgress(activeModelProgress))
  );
  const modelInstallBusy = Boolean(visibleInstallingModel || showModelProgress);
  const hasRuntimeSignal = runtimes.some((runtime) =>
    runtime.installed || runtime.running || runtime.reachable || Boolean(runtime.modelFiles?.length)
  );
  const reachableRuntimeWithoutModels = runtimes.find((runtime) =>
    runtime.reachable && !localChatModelIds(runtime.models).length
  );
  const statusChatModels = localChatModelIds([
    ...(status?.models || []),
    ...(status?.settings?.cachedModels || []),
  ]);
  const noModels = Boolean(reachableRuntimeWithoutModels)
    || (status?.reachable === true && !statusChatModels.length);
  const installedModels = Array.from(new Set([
    ...(status?.settings?.cachedModels || []),
    ...(status?.models || []),
    ...runtimes.flatMap((runtime) => runtime.models || []),
  ].map((item) => item.trim()).filter(Boolean)));
  useEffect(() => {
    if (preferredModelRuntime && (!selectedRuntimeId || !selectableModelRuntimes.some((runtime) => runtime.runtimeId === selectedRuntimeId))) {
      setSelectedRuntimeId(preferredModelRuntime.runtimeId);
    }
  }, [preferredModelRuntime?.runtimeId, selectableModelRuntimes, selectedRuntimeId]);
  useEffect(() => {
    if (modelChoices.length && !modelChoices.some((model) => model.id === selectedModel)) {
      setSelectedModel(modelChoices[0].id);
    }
  }, [modelChoices, selectedModel]);
  const statusError = error
    || status?.error
    || (noModels
      ? reachableRuntimeWithoutModels
        ? t('errorRunningNoModel', { label: reachableRuntimeWithoutModels.label })
        : t('errorEndpointNoModel')
      : null)
    || (!status?.configured && !detected.length && !hasRuntimeSignal && !checking ? t('errorNoRuntime') : null);
  const cardState = checking
    ? 'checking'
    : status?.reachable && statusChatModels.length
      ? 'ready'
      : hasRuntimeSignal
        ? 'available'
        : 'setup';
  const cardStateLabel = cardState === 'checking'
    ? t('stateChecking')
    : cardState === 'ready'
      ? t('stateReady')
      : cardState === 'available'
        ? t('stateAvailable')
        : t('stateSetupNeeded');
  const statusErrorIsError = Boolean(error || status?.error);
  return (
    <div className={`cli-login-card local-llm-card ${cardState}${embedded ? ' embedded' : ''}`}>
      <div className="local-llm-card-heading">
        <div className="local-llm-title">
          <span className="local-llm-title-icon" aria-hidden="true">
            <Cpu size={16} strokeWidth={2.25} />
          </span>
          <span className="local-llm-title-copy">
            <small>{t('onDeviceAi')}</small>
            <strong>{title === 'Local LLM setup' ? t('defaultTitleSetup') : title}</strong>
          </span>
        </div>
        <span className={`local-llm-summary-state ${cardState}`}>{cardStateLabel}</span>
      </div>
      {!embedded && (
        <p className="local-llm-card-intro">
          {t('introText')}
        </p>
      )}

      {installedModels.length > 0 && (
        <div className="local-llm-installed-models">
          <div className="local-llm-installed-head">
            <span>{t('installedModelsTitle')}</span>
            <small>{installedModels.length}</small>
          </div>
          <div className="local-llm-installed-list">
            {installedModels.map((installedModel) => (
              <span key={installedModel} title={installedModel}>{installedModel}</span>
            ))}
          </div>
        </div>
      )}

      {runtimes.length > 0 && (
        <>
          <div className="local-llm-section-heading">
            <span>{t('chooseRuntime')}</span>
            <small>{t('runtimesAvailable', { count: runtimes.length })}</small>
          </div>
          <div className="local-llm-runtime-list">
            {runtimes.map((runtime) => {
              const selected = status?.configured === true && status.settings?.baseUrl === runtime.baseUrl;
              const selectedForModelInstall = selectedModelRuntime?.runtimeId === runtime.runtimeId;
              const starting = startingRuntimeId === runtime.runtimeId;
              const installPolling = installPollingRuntimeId === runtime.runtimeId;
              const installProgress = runtime.installProgress;
              const runtimeInstallSatisfied = runtime.installed || runtime.running || runtime.reachable || runtime.canStart;
              const showInstallProgress = Boolean(
                !runtimeInstallSatisfied
                && installProgress
                && (installPolling || isVisibleLocalRuntimeInstallProgress(installProgress))
              );
              // Distinct from `showInstallProgress`: a finished install that failed
              // (`error`) or succeeded (`complete`) still shows in the bar for a few
              // minutes, but the button must re-enable so the user can retry — only
              // a genuinely running install blocks it.
              const installInFlight = !runtimeInstallSatisfied
                && (installPolling || Boolean(installProgress && isActiveLocalRuntimeInstallProgress(installProgress)));
              const chatModels = localChatModelIds(runtime.models);
              const ready = runtime.reachable && chatModels.length > 0;
              const needsModel = runtime.reachable && chatModels.length === 0;
              const modelFilesDetected = Boolean(runtime.modelFiles?.length);
              const canSelectForModelInstall = isInstallableRuntimeId(runtime.runtimeId)
                && (needsModel || (runtime.installed && !runtime.canStart) || modelFilesDetected);
              const installUrl = localRuntimeInstallUrl(runtime);
              return (
                <div
                  key={`${runtime.runtimeId}:${runtime.baseUrl}`}
                  className={`local-llm-runtime ${ready ? 'ready' : runtime.installed || modelFilesDetected ? 'installed' : 'missing'}${selectedForModelInstall && !ready ? ' selected' : ''}`}
                >
                  <div className="local-llm-runtime-main">
                    <div className="local-llm-runtime-head">
                      <span>{runtime.label}</span>
                      <small>{localRuntimeStateLabel(runtime)}</small>
                    </div>
                    <div className="local-llm-runtime-detail">{(!runtime.installed && platformReason(runtime.runtimeId)) || localRuntimeDetail(runtime)}</div>
                    {showInstallProgress && installProgress && (
                      <LocalRuntimeInstallProgressBar progress={installProgress} />
                    )}
                  </div>
                  {ready ? (
                    <button
                      type="button"
                      onClick={() => onUseRuntime(runtime)}
                      disabled={saving || selected}
                      title={runtime.baseUrl}
                    >
                      <Check size={13} />
                      {selected ? t('btnSelected') : t('btnUse')}
                    </button>
                  ) : canSelectForModelInstall ? (
                    <button
                      type="button"
                      onClick={() => setSelectedRuntimeId(runtime.runtimeId as InstallableLocalRuntimeId)}
                      disabled={saving || selectedForModelInstall}
                      title={t('titleInstallModel', { label: runtime.label })}
                    >
                      <Check size={13} />
                      {selectedForModelInstall ? t('btnSelected') : t('btnSelect')}
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={() => {
                        if (isInstallableRuntimeId(runtime.runtimeId)) setSelectedRuntimeId(runtime.runtimeId);
                        installUrl ? onInstallRuntime(runtime) : onStartRuntime(runtime);
                      }}
                      disabled={starting || installInFlight || saving || (!!installUrl && !!platformReason(runtime.runtimeId)) || (!runtime.canStart && !installUrl)}
                      title={platformReason(runtime.runtimeId) || installUrl || runtime.startHint || runtime.baseUrl}
                    >
                      {installInFlight ? <RefreshCw size={13} /> : installUrl ? <Download size={13} /> : <Play size={13} />}
                      {installInFlight ? t('btnInstalling') : starting ? t('btnStarting') : runtime.startLabel || t('btnStart')}
                    </button>
                  )}
                </div>
              );
            })}
          </div>
        </>
      )}

      {selectedModelRuntime && (
        <div className="local-llm-model-installer">
          <div className="local-llm-model-installer-head">
            <span>{t('installModelHead', { label: selectedModelRuntime.label })}</span>
            <small>
              {showModelProgress && activeModelProgress
                ? localModelInstallProgressLabel(activeModelProgress, t)
                : visibleInstallingModel
                  ? t('installingModelName', { model: visibleInstallingModel })
                  : selectedModelAlreadyInstalled
                    ? t('alreadyInstalled')
                    : localModelInstallCommandLabel(selectedModelRuntime.runtimeId)}
            </small>
          </div>
          <div className="local-llm-model-row">
            <select
              value={selectedModel}
              onChange={(event) => setSelectedModel(event.target.value)}
              disabled={saving || modelInstallBusy}
              aria-label={ui('recommendedValueModel', { value: selectedModelRuntime.label })}
            >
              {modelChoices.map((model) => {
                const installed = localRuntimeHasInstallableModel(selectedModelRuntime, model.id);
                return (
                  <option key={model.id} value={model.id}>
                    {model.label} - {model.id} - {model.detail}{installed ? ` - ${t('installedModelHint')}` : ''}
                  </option>
                );
              })}
            </select>
            <button
              type="button"
              onClick={() => {
                if (!selectedModelAlreadyInstalled) onInstallModel(selectedModelRuntime, modelToInstall);
              }}
              disabled={saving || modelInstallBusy || selectedModelAlreadyInstalled || !modelToInstall}
              title={
                modelToInstall
                  ? selectedModelAlreadyInstalled
                    ? t('titleAlreadyInstalled', { model: modelToInstall })
                    : `${localModelInstallCommandLabel(selectedModelRuntime.runtimeId)} ${modelToInstall}`
                  : t('chooseAModel')
              }
            >
              {selectedModelAlreadyInstalled ? <Check size={13} /> : <Download size={13} />}
              {modelInstallBusy ? t('btnInstalling') : selectedModelAlreadyInstalled ? t('btnInstalled') : t('btnInstall')}
            </button>
          </div>
          <input
            value={customModel}
            onChange={(event) => setCustomModel(event.target.value)}
            placeholder={localModelInstallPlaceholder(selectedModelRuntime.runtimeId, t)}
            aria-label={ui('customValueModel', { value: selectedModelRuntime.label })}
            disabled={saving || modelInstallBusy}
          />
          {showModelProgress && activeModelProgress && (
            <LocalModelInstallProgressBar progress={activeModelProgress} />
          )}
          {selectedModelRuntime.runtimeId === 'llamacpp' && (
            <div className="local-llm-model-note">
              {t('downloadsToModelsNote')}
            </div>
          )}
        </div>
      )}

      {detected.length > 0 && !runtimes.some((runtime) => runtime.reachable) && (
        <div className="local-llm-detected">
          {detected.map((item) => (
            <button
              key={item.baseUrl}
              type="button"
              onClick={() => onBaseUrlChange(item.baseUrl)}
              title={item.error || item.baseUrl}
            >
              <span>{item.label || t('detectedRuntimeDefault')}</span>
              <small>{item.models?.length ? t('modelsCount', { count: item.models.length }) : item.baseUrl}</small>
            </button>
          ))}
        </div>
      )}
      <form
        className="local-llm-form"
        onSubmit={(event) => {
          event.preventDefault();
          if (!saving) onSave();
        }}
      >
        <div className="local-llm-section-heading connection">
          <span>{t('manualConnection')}</span>
          <small>{t('openaiCompatible')}</small>
        </div>
        <label className="local-llm-form-field">
          <span>{t('serverUrl')}</span>
          <input
            value={baseUrl}
            onChange={(event) => onBaseUrlChange(event.target.value)}
            placeholder="http://127.0.0.1:11434/v1"
            aria-label={ui('localLLMBaseURL')}
          />
        </label>
        <label className="local-llm-form-field">
          <span>{t('apiKey')} <small>{t('optional')}</small></span>
          <input
            value={apiKey}
            onChange={(event) => onApiKeyChange(event.target.value)}
            placeholder={status?.settings?.hasApiKey ? t('apiKeySaved') : t('apiKeyNotRequired')}
            aria-label={ui('localLLMAPIKey')}
            type="password"
          />
        </label>
        <div className="cli-login-actions">
          <button type="button" onClick={onRefresh} disabled={checking || saving}>
            <RefreshCw size={14} />
            {checking ? t('btnChecking') : t('btnRefresh')}
          </button>
          <button type="submit" disabled={saving || !baseUrl.trim()}>
            <Check size={14} />
            {saving ? t('btnSaving') : t('btnSave')}
          </button>
        </div>
      </form>
      {statusError && (
        <div className={`local-llm-status-message ${statusErrorIsError ? 'error' : 'notice'}`} role={statusErrorIsError ? 'alert' : 'status'}>
          <Info size={14} strokeWidth={2.2} aria-hidden="true" />
          <span>{statusError}</span>
        </div>
      )}
      <ModelsPanel />
    </div>
  );
}
