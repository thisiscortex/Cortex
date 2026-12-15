+'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { useTranslations } from 'next-intl';
import { ChevronDown, Settings } from 'lucide-react';
import { FALLBACK_AGENT_MODEL_OPTIONS, fallbackModelOption, getAgentModelOption, type AgentModelOption } from '@/lib/agent-config';
import type { ReasoningLevel } from '@/lib/engines/types';
import { localActiveTagLabel, localInstalledProviderChoices, localModelDisplayText, localModelMatches } from '../local-llm/helpers';
import type { AgentConfigSaveState, Provider } from './types';
import { ModelPicker } from './ModelPicker';
import { FastModeControl } from './FastModeControl';
import { ComposerMenuGroup } from '../chat/composer/ComposerMenuGroup';
import type { LocalLlmStatus, LocalProviderChoice, LocalRuntimeDiscovery } from '../local-llm/types';

const effortKeys = { none: 'effortNone', low: 'effortLow', medium: 'effortMedium', high: 'effortHigh', xhigh: 'effortXhigh', max: 'effortMax' } as const;
export function AgentControls({
  provider,
  disabled,
  models,
  model,
  reasoning,
  fastMode,
  saveState,
  localStatus,
  onModelChange,
  onReasoningChange,
  onFastModeChange,
  onUseLocalRuntime,
  onOpenLocalSettings,
}: {
  provider: Provider;
  disabled?: boolean;
  models: AgentModelOption[];
  model: string;
  reasoning: ReasoningLevel;
  fastMode?: boolean;
  saveState?: AgentConfigSaveState;
  localStatus?: LocalLlmStatus | null;
  onModelChange: (model: string) => void;
  onReasoningChange: (reasoning: ReasoningLevel) => void;
  onFastModeChange?: (enabled: boolean) => void;
  onUseLocalRuntime?: (runtime: LocalRuntimeDiscovery) => void | Promise<void>;
  onOpenLocalSettings?: () => void;
}) {
  const ui = useTranslations('interfaceLabels');
  const t = useTranslations('sessionWorkspace');
  const [localMenuOpen, setLocalMenuOpen] = useState(false);
  const localMenuRef = useRef<HTMLDivElement | null>(null);
  const options = models.length ? models : FALLBACK_AGENT_MODEL_OPTIONS[provider];
  const selected = getAgentModelOption(provider, model, options) || options.find((option) => !option.disabled) || fallbackModelOption(provider);
  const hasModels = options.length > 0;
  const showReasoning = selected.reasoningLevels.length > 0;
  const showFastMode = !!selected.fastMode && typeof fastMode === 'boolean' && !!onFastModeChange;
  const metaModelDescription = provider === 'meta' && selected.value.endsWith('-contributor')
    ? selected.description || ''
    : '';
  const modelDescriptionId = metaModelDescription ? 'active-meta-model-description' : undefined;
  const reasoningLabel = (level: ReasoningLevel) => ui(effortKeys[level]);
  const modelTitle = provider === 'kimi'
    ? ui('kimiModel')
    : ui('model');
  const localProviders = provider === 'local'
    ? localInstalledProviderChoices(localStatus, selected.value)
    : [];
  const localTagLabel = provider === 'local'
    ? localActiveTagLabel(localProviders, selected.value || selected.label)
    : '';

  useEffect(() => {
    if (!localMenuOpen) return;
    const closeOnPointer = (event: MouseEvent) => {
      if (localMenuRef.current?.contains(event.target as Node)) return;
      setLocalMenuOpen(false);
    };
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setLocalMenuOpen(false);
    };
    document.addEventListener('mousedown', closeOnPointer);
    document.addEventListener('keydown', closeOnEscape);
    return () => {
      document.removeEventListener('mousedown', closeOnPointer);
      document.removeEventListener('keydown', closeOnEscape);
    };
  }, [localMenuOpen]);

  const selectLocalProvider = useCallback((choice: LocalProviderChoice) => {
    if (choice.runtime.baseUrl && onUseLocalRuntime) {
      void onUseLocalRuntime(choice.runtime);
    } else if (choice.models[0]) {
      onModelChange(choice.models[0]);
    }
    setLocalMenuOpen(false);
  }, [onModelChange, onUseLocalRuntime]);

  const selectLocalModel = useCallback((choice: LocalProviderChoice, selectedLocalModel: string) => {
    if (choice.selected || !onUseLocalRuntime) {
      onModelChange(selectedLocalModel);
    } else {
      void onUseLocalRuntime(choice.runtime);
    }
    setLocalMenuOpen(false);
  }, [onModelChange, onUseLocalRuntime]);

  return (
    <div className="agent-chat-controls" data-fast-mode={showFastMode} aria-label={t('agentModelSettings')}>
      {provider === 'local' ? (
        <div className="agent-chat-local-picker" ref={localMenuRef}>
          <button
            type="button"
            className="agent-chat-local-tag"
            onClick={() => setLocalMenuOpen((open) => !open)}
            disabled={disabled || (!hasModels && localProviders.length === 0)}
            aria-haspopup="menu"
            aria-expanded={localMenuOpen}
            title={selected.value || selected.label || ui('localLLM')}
          >
            <span>{localTagLabel}</span>
            <ChevronDown size={13} strokeWidth={2.3} aria-hidden="true" />
          </button>
          {localMenuOpen && (
            <div className="agent-chat-local-menu" role="menu" aria-label={t('installedLocalLlmProviders')}>
              {localProviders.length ? localProviders.map((choice) => (
                <div
                  key={`${choice.runtime.runtimeId}:${choice.runtime.baseUrl}`}
                  className={`agent-chat-local-provider${choice.selected ? ' selected' : ''}`}
                >
                  <button
                    type="button"
                    className="agent-chat-local-provider-btn"
                    onClick={() => selectLocalProvider(choice)}
                    role="menuitem"
                    title={choice.runtime.baseUrl || choice.runtime.startHint}
                  >
                    <span>{choice.label}</span>
                    <small>{choice.models.length}</small>
                  </button>
                  <div className="agent-chat-local-models" role="list" aria-label={ui('valueInstalledModels', { value: choice.label })}>
                    {choice.models.length ? choice.models.map((installedModel) => (
                      <button
                        key={installedModel}
                        type="button"
                        className={localModelMatches(installedModel, selected.value) ? 'active' : undefined}
                        onClick={() => selectLocalModel(choice, installedModel)}
                        title={installedModel}
                        role="listitem"
                      >
                        {localModelDisplayText(installedModel)}
                      </button>
                    )) : (
                      <span>{t('noInstalledModels')}</span>
                    )}
                  </div>
                </div>
              )) : (
                <div className="agent-chat-local-empty" role="menuitem">{t('noInstalledProviders')}</div>
              )}
            </div>
          )}
        </div>
      ) : (
        <ModelPicker
          options={options}
          value={hasModels ? model : ''}
          onChange={onModelChange}
          disabled={disabled}
          emptyLabel={provider === 'meta' ? ui('noMetaModelsAvailable') : ui('noLocalModels')}
          title={hasModels ? `${selected.label}\n${modelTitle}${metaModelDescription ? `\n${metaModelDescription}` : ''}` : modelTitle}
          describedBy={modelDescriptionId}
        />
      )}
      <ComposerMenuGroup section="tools">
      {provider === 'local' && onOpenLocalSettings && (
        <button
          type="button"
          className="agent-chat-settings-btn"
          onClick={onOpenLocalSettings}
          disabled={disabled}
          aria-label={t('localLlmSettings')}
          title={t('localLlmSettings')}
        >
          <Settings size={15} strokeWidth={2.2} aria-hidden="true" />
        </button>
      )}
      </ComposerMenuGroup>
      {showReasoning && (
        <select
          className="agent-chat-select agent-chat-reasoning"
          value={reasoning}
          onChange={(event) => onReasoningChange(event.target.value as ReasoningLevel)}
          disabled={disabled}
          aria-label={t('reasoning')}
          title={`${t('reasoning')}: ${reasoningLabel(reasoning)}`}
        >
          {selected.reasoningLevels.map((level) => (
            <option key={level} value={level}>
              {reasoningLabel(level)}
            </option>
          ))}
        </select>
      )}
      {showFastMode && (
        <FastModeControl
          enabled={fastMode === true}
          disabled={disabled}
          description={selected.fastMode?.description}
          onChange={onFastModeChange!}
        />
      )}
      {metaModelDescription && (
        <span id={modelDescriptionId} hidden>{metaModelDescription}</span>
      )}
      {saveState && (
        <span
          className={`agent-chat-save-status ${saveState.status}`}
          role={saveState.status === 'error' ? 'alert' : 'status'}
          title={saveState.message}
          aria-live="polite"
        >
          {saveState.status === 'saving'
            ? saveState.operation === 'model'
              ? 'Saving model…'
              : saveState.operation === 'reasoning'
                ? 'Saving reasoning…'
                : t('savingFastMode')
            : saveState.message || (saveState.operation === 'fastMode' ? t('fastModeSaveError') : undefined)}
        </span>
      )}
    </div>
  );
}
