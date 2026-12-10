'use client';

import { AppOverlay } from '../NativeViewOcclusion';
import { AgentModelOption, fallbackModelOption, formatModelContextWindow, getAgentModelOption } from '@/lib/agent-config';
import { Cpu, X } from 'lucide-react';
import LocalLlmSetupCard, { type LocalLlmSetupCardProps } from './LocalLlmSetupCard';
import { useTranslations } from 'next-intl';

export default function LocalLlmSettingsModal({
  models,
  model,
  onModelChange,
  onClose,
  ...setupProps
}: LocalLlmSetupCardProps & {
  models: AgentModelOption[];
  model: string;
  onModelChange: (model: string) => void;
  onClose: () => void;
}) {
  const t = useTranslations('localLlm');
  const selected = getAgentModelOption('local', model, models) || models[0] || fallbackModelOption('local');
  const hasModels = models.length > 0;
  const status = setupProps.status;
  const subtitle = status?.settings?.baseUrl || status?.baseUrl || setupProps.baseUrl || t('configureEndpoint');

  return (
    <AppOverlay className="local-llm-settings-overlay" onClick={onClose} role="presentation">
      <div
        className="local-llm-settings-modal"
        role="dialog"
        aria-modal="true"
        aria-labelledby="local-llm-settings-title"
        onClick={(event) => event.stopPropagation()}
      >
        <div className="local-llm-settings-head">
          <div>
            <div id="local-llm-settings-title" className="local-llm-settings-title">
              <Cpu size={16} strokeWidth={2.3} aria-hidden="true" />
              {t('settingsTitle')}
            </div>
            <div className="local-llm-settings-subtitle">{subtitle}</div>
          </div>
          <button
            type="button"
            className="local-llm-settings-close"
            onClick={onClose}
            aria-label={t('closeAria')}
            title={t('closeTitle')}
          >
            <X size={15} strokeWidth={2.3} aria-hidden="true" />
          </button>
        </div>

        <div className="local-llm-active-model">
          <div className="local-llm-active-model-head">
            <span>{t('activeModel')}</span>
            <small>{hasModels ? formatModelContextWindow(selected.contextWindow) : t('noChatModels')}</small>
          </div>
          <select
            value={hasModels ? model : ''}
            onChange={(event) => onModelChange(event.target.value)}
            disabled={!hasModels}
            aria-label={t('activeModel')}
          >
            {hasModels ? models.map((option) => (
              <option key={option.value} value={option.value} disabled={option.disabled}>
                {option.label}
              </option>
            )) : <option value="">{t('installChatModelFirst')}</option>}
          </select>
        </div>

        <LocalLlmSetupCard
          {...setupProps}
          title={t('runtimeAndDownloads')}
          embedded
        />
      </div>
    </AppOverlay>
  );
}
