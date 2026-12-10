import type { ReactNode } from 'react';
import type {
  AntigravityCliStatus,
  GrokCliStatus,
  InstallingLocalModel,
  KimiCliStatus,
  LocalLlmStatus,
  LocalRuntimeDiscovery,
  LocalRuntimeId,
} from '../local-llm/types';
import type { MetaModelApiStatus, MetaModelApiStatusPhase } from './types';
import ClaudeCliLoginCard from '../provider-onboarding/ClaudeCliLoginCard';
import CodexCliLoginCard from '../provider-onboarding/CodexCliLoginCard';
import AntigravityCliInstallCard from '../provider-onboarding/AntigravityCliInstallCard';
import AntigravityCliLoginCard from '../provider-onboarding/AntigravityCliLoginCard';
import GrokCliInstallCard from '../provider-onboarding/GrokCliInstallCard';
import GrokCliLoginCard from '../provider-onboarding/GrokCliLoginCard';
import KimiCliInstallCard from '../provider-onboarding/KimiCliInstallCard';
import KimiCliLoginCard from '../provider-onboarding/KimiCliLoginCard';
import LocalLlmSetupCard from '../local-llm/LocalLlmSetupCard';
import { MetaModelApiInputGate } from './MetaModelApiControls';
import { ProviderApiKeyAttentionCard } from '../provider-auth/ProviderApiKeyAttentionCard';

export interface ProviderAuthCardProps {
  providerApiKeyAttention: 'claude' | 'codex' | null;
  onOpenProviderAuthSettings: () => void;
  metaModelApiSendBlocked: boolean;
  metaModelApiStatusPhase: MetaModelApiStatusPhase;
  metaModelApiStatus: MetaModelApiStatus | null;
  metaModelApiStatusError: string | null;
  onRetryMetaModelApi: () => void;
  onOpenMetaSettings: () => void;

  /** Start this provider's sign-in automatically when its card appears. */
  autoStartLogin?: 'claude' | 'codex' | null;

  claudeCliSendBlocked: boolean;
  checkingClaudeCliLogin: boolean;
  onOpenInternalBrowser: (url: string) => Promise<void>;
  onCloseInternalBrowser: () => Promise<void>;
  onClaudeLoggedIn: () => void;

  codexCliSendBlocked: boolean;
  checkingCodexCliLogin: boolean;
  onCodexLoggedIn: () => void;

  antigravityCliMissing: boolean;
  antigravityCliNeedsLogin: boolean;
  checkingAntigravityCliLogin: boolean;
  antigravityCliStatus: AntigravityCliStatus | null;
  onAntigravityInstalled: () => void;
  onAntigravityLoggedIn: () => void;
  onCloseAntigravityInternalBrowser: () => Promise<void>;
  onRefreshAntigravityStatus: () => void;

  grokCliMissing: boolean;
  grokCliNeedsLogin: boolean;
  checkingGrokCliLogin: boolean;
  grokCliStatus: GrokCliStatus | null;
  onGrokInstalled: () => void;
  onGrokLoggedIn: () => void;
  onRefreshGrokStatus: () => void;

  kimiCliMissing: boolean;
  kimiCliNeedsLogin: boolean;
  checkingKimiCliLogin: boolean;
  kimiCliStatus: KimiCliStatus | null;
  onKimiInstalled: () => void;
  onKimiLoggedIn: () => void;
  onRefreshKimiStatus: () => void;

  localLlmSendBlocked: boolean;
  localLlmStatus: LocalLlmStatus | null;
  checkingLocalLlm: boolean;
  localSetupBaseUrl: string;
  localSetupApiKey: string;
  localSetupSaving: boolean;
  localSetupError: string | null;
  startingLocalRuntimeId: LocalRuntimeId | null;
  installPollingLocalRuntimeId: LocalRuntimeId | null;
  installingModel: InstallingLocalModel | null;
  onBaseUrlChange?: (url: string) => void;
  onApiKeyChange?: (key: string) => void;
  onSave?: () => void;
  onRefresh?: () => void;
  onLocalBaseUrlChange?: (url: string) => void;
  onLocalApiKeyChange?: (key: string) => void;
  onSaveLocalLlmConfig?: () => void;
  onRefreshLocalLlmStatus?: () => void;
  onUseRuntime?: (runtime: LocalRuntimeDiscovery) => void;
  onStartRuntime?: (runtime: LocalRuntimeDiscovery) => void;
  onInstallRuntime?: (runtime: LocalRuntimeDiscovery) => void;
  onInstallModel?: (runtime: LocalRuntimeDiscovery, model: string) => void;
  onUseDiscoveredLocalRuntime?: (runtime: LocalRuntimeDiscovery) => void;
  onStartDiscoveredLocalRuntime?: (runtime: LocalRuntimeDiscovery) => void;
  onInstallDiscoveredLocalRuntime?: (runtime: LocalRuntimeDiscovery) => void;
  onInstallLocalRuntimeModel?: (runtime: LocalRuntimeDiscovery, model: string) => void;
}

export type ProviderAuthCardBlockState = Pick<ProviderAuthCardProps,
  | 'providerApiKeyAttention' | 'metaModelApiSendBlocked'
  | 'claudeCliSendBlocked' | 'checkingClaudeCliLogin'
  | 'codexCliSendBlocked' | 'checkingCodexCliLogin'
  | 'antigravityCliMissing' | 'antigravityCliNeedsLogin' | 'checkingAntigravityCliLogin'
  | 'grokCliMissing' | 'grokCliNeedsLogin' | 'checkingGrokCliLogin'
  | 'kimiCliMissing' | 'kimiCliNeedsLogin' | 'checkingKimiCliLogin'
  | 'localLlmSendBlocked'
>;

/**
 * Mirrors the conditions ProviderAuthCard checks before rendering a gate card.
 * Callers use this to decide whether to render <ProviderAuthCard/> at all —
 * the component itself returns null when nothing is blocked, but a null-returning
 * element is still a truthy ReactNode, so an `inputGate ? inputGate : <ChatInput/>`
 * check can't tell the difference without this.
 */
export function isProviderAuthCardBlocking(state: ProviderAuthCardBlockState): boolean {
  return (
    !!state.providerApiKeyAttention
    || state.metaModelApiSendBlocked
    || (state.claudeCliSendBlocked && !state.checkingClaudeCliLogin)
    || (state.codexCliSendBlocked && !state.checkingCodexCliLogin)
    || (state.antigravityCliMissing && !state.checkingAntigravityCliLogin)
    || (state.antigravityCliNeedsLogin && !state.checkingAntigravityCliLogin)
    || (state.grokCliMissing && !state.checkingGrokCliLogin)
    || (state.grokCliNeedsLogin && !state.checkingGrokCliLogin)
    || (state.kimiCliMissing && !state.checkingKimiCliLogin)
    || (state.kimiCliNeedsLogin && !state.checkingKimiCliLogin)
    || state.localLlmSendBlocked
  );
}

export function ProviderAuthCard(props: ProviderAuthCardProps): ReactNode {
  if (props.providerApiKeyAttention) {
    return (
      <div className="cli-login-input-gate">
        <ProviderApiKeyAttentionCard
          provider={props.providerApiKeyAttention}
          onOpenSettings={props.onOpenProviderAuthSettings}
        />
      </div>
    );
  }

  if (props.metaModelApiSendBlocked) {
    return (
      <MetaModelApiInputGate
        phase={props.metaModelApiStatusPhase}
        status={props.metaModelApiStatus}
        error={props.metaModelApiStatusError}
        onRetry={props.onRetryMetaModelApi}
        onOpenSettings={props.onOpenMetaSettings}
      />
    );
  }

  if (props.claudeCliSendBlocked && !props.checkingClaudeCliLogin) {
    return (
      <div className="cli-login-input-gate">
        <ClaudeCliLoginCard
          onOpenInternalBrowser={props.onOpenInternalBrowser}
          onCloseInternalBrowser={props.onCloseInternalBrowser}
          onLoggedIn={props.onClaudeLoggedIn}
          autoStart={props.autoStartLogin === 'claude'}
        />
      </div>
    );
  }

  if (props.codexCliSendBlocked && !props.checkingCodexCliLogin) {
    return (
      <div className="cli-login-input-gate">
        <CodexCliLoginCard
          onOpenInternalBrowser={props.onOpenInternalBrowser}
          onCloseInternalBrowser={props.onCloseInternalBrowser}
          onLoggedIn={props.onCodexLoggedIn}
          autoStart={props.autoStartLogin === 'codex'}
        />
      </div>
    );
  }

  if (props.antigravityCliMissing && !props.checkingAntigravityCliLogin) {
    return (
      <div className="cli-login-input-gate">
        <AntigravityCliInstallCard
          status={props.antigravityCliStatus}
          checking={props.checkingAntigravityCliLogin}
          onInstalled={props.onAntigravityInstalled}
          onRefresh={props.onRefreshAntigravityStatus}
        />
      </div>
    );
  }

  if (props.antigravityCliNeedsLogin && !props.checkingAntigravityCliLogin) {
    return (
      <div className="cli-login-input-gate">
        <AntigravityCliLoginCard
          onCloseInternalBrowser={props.onCloseAntigravityInternalBrowser}
          onLoggedIn={props.onAntigravityLoggedIn}
        />
      </div>
    );
  }

  if (props.grokCliMissing && !props.checkingGrokCliLogin) {
    return (
      <div className="cli-login-input-gate">
        <GrokCliInstallCard
          status={props.grokCliStatus}
          checking={props.checkingGrokCliLogin}
          onInstalled={props.onGrokInstalled}
          onRefresh={props.onRefreshGrokStatus}
        />
      </div>
    );
  }

  if (props.grokCliNeedsLogin && !props.checkingGrokCliLogin) {
    return (
      <div className="cli-login-input-gate">
        <GrokCliLoginCard
          onLoggedIn={props.onGrokLoggedIn}
        />
      </div>
    );
  }

  if (props.kimiCliMissing && !props.checkingKimiCliLogin) {
    return (
      <div className="cli-login-input-gate">
        <KimiCliInstallCard
          status={props.kimiCliStatus}
          checking={props.checkingKimiCliLogin}
          onInstalled={props.onKimiInstalled}
          onRefresh={props.onRefreshKimiStatus}
        />
      </div>
    );
  }

  if (props.kimiCliNeedsLogin && !props.checkingKimiCliLogin) {
    return (
      <div className="cli-login-input-gate">
        <KimiCliLoginCard
          purchaseRequired={props.kimiCliStatus?.purchaseRequired === true}
          statusMessage={props.kimiCliStatus?.error}
          onLoggedIn={props.onKimiLoggedIn}
        />
      </div>
    );
  }

  if (props.localLlmSendBlocked) {
    return (
      <div className="cli-login-input-gate local-llm-input-gate">
        <LocalLlmSetupCard
          status={props.localLlmStatus}
          checking={props.checkingLocalLlm}
          baseUrl={props.localSetupBaseUrl}
          apiKey={props.localSetupApiKey}
          saving={props.localSetupSaving}
          error={props.localSetupError}
          onBaseUrlChange={props.onBaseUrlChange || props.onLocalBaseUrlChange || (() => {})}
          onApiKeyChange={props.onApiKeyChange || props.onLocalApiKeyChange || (() => {})}
          onSave={props.onSave || props.onSaveLocalLlmConfig || (() => {})}
          onRefresh={props.onRefresh || props.onRefreshLocalLlmStatus || (() => {})}
          onUseRuntime={props.onUseRuntime || props.onUseDiscoveredLocalRuntime || (() => {})}
          onStartRuntime={props.onStartRuntime || props.onStartDiscoveredLocalRuntime || (() => {})}
          onInstallRuntime={props.onInstallRuntime || props.onInstallDiscoveredLocalRuntime || (() => {})}
          onInstallModel={props.onInstallModel || props.onInstallLocalRuntimeModel || (() => {})}
          startingRuntimeId={props.startingLocalRuntimeId}
          installPollingRuntimeId={props.installPollingLocalRuntimeId}
          installingModel={props.installingModel?.model || null}
        />
      </div>
    );
  }

  return null;
}

export default ProviderAuthCard;
