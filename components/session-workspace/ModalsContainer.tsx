import BuilderPassHost from '../appstore/BuilderPassHost';
import CortexAccessGate from '../appstore/CortexAccessGate';
import type { ReactNode } from 'react';
import { useTranslations } from 'next-intl';
import type { Provider, VoiceTtsKeyProvider } from './types';
import type { BuilderTargetRequest } from '../cortex-builder/builderFlow';
import type { AgentModelOption } from '@/lib/agent-config';
import type { PermissionMode } from '@/lib/engines/types';
import type { VoiceFilterPreset, VoiceModePreference } from '@/lib/voice/types';
import type { RealtimePersonaId } from '@/lib/voice/persona';
import type { EntityReference } from '@/lib/knowledge-graph/types';
import type {
  AppStoreSubscription,
  CrmOauthCaptureCompletion,
  PostizCaptureCompletion,
} from './types';
import type {
  InstallingLocalModel,
  LocalLlmStatus,
  LocalRuntimeDiscovery,
  LocalRuntimeId,
} from '../local-llm/types';
import type { MetaModelApiStatus } from './types';
import type { UiConversationSource } from '@/lib/ui-conversation-sources';
import dynamic from 'next/dynamic';
import { voiceFilterForRealtimePersona } from '@/lib/voice/persona';
import { AutoUpdater } from '../updater/AutoUpdater';
import WhatsNewPopup from '../whats-new/WhatsNewPopup';
import { AppStoreDrawer } from './AppStoreDrawer';

// Split from the main client bundle: each modal (and its exclusive deps)
// loads on first open instead of first paint. All of these render null
// while closed (or mount only behind their open flag), so `loading` is
// intentionally null — a skeleton would flash where today there is
// nothing. Gates and props are unchanged.
const SettingsModal = dynamic(() => import('../SettingsModal'), {
  ssr: false,
  loading: () => null,
});
const ProviderMcpManager = dynamic(() => import('../mcp-manager/ProviderMcpManager'), {
  ssr: false,
  loading: () => null,
});
const UsageView = dynamic(() => import('../UsageView'), {
  ssr: false,
  loading: () => null,
});
const BuilderApp = dynamic(() => import('../cortex-builder/BuilderApp'), {
  ssr: false,
  loading: () => null,
});
const ScheduledTasksManager = dynamic(() => import('../ScheduledTasksManager'), {
  ssr: false,
  loading: () => null,
});
const LocalLlmSettingsModal = dynamic(() => import('../local-llm/LocalLlmSettingsModal'), {
  ssr: false,
  loading: () => null,
});
const MuseCodeLoginFlow = dynamic(() => import('../provider-onboarding/MuseCodeLoginFlow'), {
  ssr: false,
  loading: () => null,
});
const GlobalSearch = dynamic(() => import('../GlobalSearch'), {
  ssr: false,
  loading: () => null,
});
import LocalConciergeRealtimeSupervisor from '../local-concierge/LocalConciergeRealtimeSupervisor';
import { DEFAULT_VOICE_FILTER_PRESET } from '@/lib/voice/types';
import { normalizeAgentModel } from '@/lib/agent-config';
import { X } from 'lucide-react';
import { FileViewerHost } from '../file-viewer/FileViewerHost';
import { KeyboardShortcutsHost } from '../keyboard-shortcuts/KeyboardShortcutsHost';
import { BrainBuildObserver } from '../perspectives/BrainBuildObserver';

export interface ModalsContainerProps {
  voiceApiKeySetupNotice: string | null;
  onDismissVoiceApiKeyNotice: () => void;
  showSettings: boolean;
  settingsInitialCategory?: string;
  onCloseSettings: () => void;
  fontScale: number;
  onChangeFontScale: (scale: number) => void;
  onStartVoiceAutoKeySetup?: (provider: VoiceTtsKeyProvider) => Promise<void>;
  selectedVoicePersona: RealtimePersonaId;
  defaultVoicePersona: RealtimePersonaId;
  voiceFilter: VoiceFilterPreset;
  voiceMode: VoiceModePreference;
  voiceName: string | null;
  voicePersona: RealtimePersonaId;
  hasSessionVoiceSettings: boolean;
  activeSessionProvider?: Provider;
  activeLocalIds: { slug: string; sessionId: string } | null;
  chatCwd?: string;
  onUpdateVoiceSessionSettings?: (patch: any) => Promise<void>;
  onUpdateDefaultVoiceSettings?: (patch: any) => Promise<void>;
  globalPermissionMode: PermissionMode;
  onChangeGlobalPermissionMode: (mode: PermissionMode) => Promise<void>;
  mcpModalOpen: boolean;
  mcpModalInitialView: 'mcp' | 'plugins';
  onCloseMcpModal: () => void;
  onCreateUserMcp?: () => void;
  mcpProvider: 'claude' | 'codex' | 'meta' | 'antigravity';
  usageOpen: boolean;
  onCloseUsage: () => void;
  builderOpen: boolean;
  /** The target the sidebar's Builder badge asked Builder to select (`nonce` makes each click count). */
  builderTargetRequest?: BuilderTargetRequest | null;
  onCloseBuilder: () => void;
  onOpenExternalUrl: (url: string) => Promise<void>;
  onStartBuilderGithubPatSetup: () => Promise<void>;
  onShowBuilder: () => void;
  onOpenGoogleConsent: (url: string) => Promise<void>;
  onOpenBuilderWorkspaceProject: (workspacePath: string, title?: string, firstMessage?: string) => void;
  onOpenBuilderFromAppStore: () => void;
  scheduledTasksOpen: boolean;
  onCloseScheduledTasks: () => void;
  onStartNativeAutomationSetup?: () => void;
  supportsConversationalAutomation: boolean;
  localLlmSettingsOpen: boolean;
  onCloseLocalLlmSettings: () => void;
  localLlmStatus: LocalLlmStatus | null;
  checkingLocalLlm: boolean;
  localSetupBaseUrl: string;
  localSetupApiKey: string;
  localSetupSaving: boolean;
  localSetupError: string | null;
  localAgentOptions: AgentModelOption[];
  localAgentModel: string;
  startingLocalRuntimeId: LocalRuntimeId | null;
  installPollingLocalRuntimeId: LocalRuntimeId | null;
  installingModel: InstallingLocalModel | null;
  onLocalModelChange: (model: string) => void;
  onLocalBaseUrlChange: (url: string) => void;
  onLocalApiKeyChange: (key: string) => void;
  onSave?: () => void;
  onRefresh?: () => void;
  onSaveLocalLlmConfig?: () => void;
  onRefreshLocalLlmStatus?: () => void;
  onUseDiscoveredLocalRuntime: (runtime: LocalRuntimeDiscovery) => void;
  onStartDiscoveredLocalRuntime: (runtime: LocalRuntimeDiscovery) => void;
  onInstallDiscoveredLocalRuntime: (runtime: LocalRuntimeDiscovery) => void;
  onInstallLocalRuntimeModel: (runtime: LocalRuntimeDiscovery, model: string) => void;
  metaModelApiSetupOpen: boolean;
  onCloseMetaModelApiSetup: () => void;
  metaModelApiStatus: MetaModelApiStatus | null;
  onRefreshMetaModelApi: () => Promise<void>;
  onOpenMetaLoginBrowser: (url: string) => Promise<void>;
  onCloseMetaLoginBrowser: () => Promise<void>;
  autoUpdateEnabled: boolean;
  appStoreOpen: boolean;
  onCloseAppStore: () => void;
  installedVersions: Record<string, string>;
  skoolOutreachEnabled: boolean;
  onRefreshInstalledProducts: () => void;
  onSkoolOutreachChange: (enabled: boolean) => Promise<void>;
  onOpenInternalBrowserFromAppStore: (url: string) => Promise<void>;
  appStoreCheckoutCompletion: number;
  onFinishAppStoreCheckoutRefresh: () => void;
  onOpenAppStoreCheckout: (url: string) => Promise<void>;
  postizCaptureCompletion: PostizCaptureCompletion | null;
  onPostizCaptureConsumed: () => void;
  crmOauthCaptureCompletion: CrmOauthCaptureCompletion | null;
  onCrmOauthCaptureConsumed: () => void;
  crmDesktopError: string | null;
  onCrmDesktopErrorConsumed: () => void;
  globalSearchOpen: boolean;
  onCloseGlobalSearch: () => void;
  onOpenConversationFromRef: (ref: EntityReference) => void;
  onOpenWebConversation: (source: UiConversationSource, id: string, name: string) => void;
}

export function ModalsContainer(props: ModalsContainerProps) {
  const t = useTranslations('sessionWorkspace');

  return (
    <>
      <FileViewerHost />
      <LocalConciergeRealtimeSupervisor />
      {props.voiceApiKeySetupNotice && (
        <div className="voice-api-key-setup-toast" role="status">
          <span>{props.voiceApiKeySetupNotice}</span>
          <button
            type="button"
            onClick={props.onDismissVoiceApiKeyNotice}
            aria-label={t('dismissApiKeySetup')}
          >
            <X size={14} aria-hidden="true" />
          </button>
        </div>
      )}
      <KeyboardShortcutsHost />
      {props.showSettings && (
        <SettingsModal
          initialCategoryId={props.settingsInitialCategory}
          onClose={props.onCloseSettings}
          fontScale={props.fontScale}
          onChangeFontScale={props.onChangeFontScale}
          onStartAutoKeySetup={props.onStartVoiceAutoKeySetup!}
          voiceFilter={voiceFilterForRealtimePersona(props.selectedVoicePersona, props.voiceFilter)}
          realtimeVoiceSettings={props.hasSessionVoiceSettings && props.activeSessionProvider && props.activeLocalIds && props.chatCwd
            ? {
              provider: props.activeSessionProvider,
              slug: props.activeLocalIds.slug,
              sessionId: props.activeLocalIds.sessionId,
              cwd: props.chatCwd,
              mode: props.voiceMode,
              voiceName: props.voiceName,
              voiceFilter: props.voiceFilter,
              voicePersona: props.voicePersona,
              onChange: props.onUpdateVoiceSessionSettings!,
            }
            : {
              mode: props.voiceMode,
              voiceName: null,
              voiceFilter: DEFAULT_VOICE_FILTER_PRESET,
              voicePersona: props.defaultVoicePersona,
              onChange: props.onUpdateDefaultVoiceSettings!,
            }}
          permissionMode={props.globalPermissionMode}
          onChangePermissionMode={props.onChangeGlobalPermissionMode}
          onOpenGoogleConsent={props.onOpenGoogleConsent}
        />
      )}
      <ProviderMcpManager
        provider={props.mcpProvider}
        open={props.mcpModalOpen}
        initialView={props.mcpModalInitialView}
        onClose={props.onCloseMcpModal}
        onCreateUserMcp={props.onCreateUserMcp}
      />
      <UsageView open={props.usageOpen} onClose={props.onCloseUsage} />
      <BuilderApp
        open={props.builderOpen}
        onClose={props.onCloseBuilder}
        onOpenUrl={props.onOpenExternalUrl}
        onStartGithubPatSetup={props.onStartBuilderGithubPatSetup}
        onShowBuilder={props.onShowBuilder}
        onOpenWorkspaceProject={props.onOpenBuilderWorkspaceProject}
        targetRequest={props.builderTargetRequest ?? null}
      />
      <ScheduledTasksManager
        open={props.scheduledTasksOpen}
        onClose={props.onCloseScheduledTasks}
        onCreate={props.supportsConversationalAutomation && props.onStartNativeAutomationSetup
          ? () => {
            props.onCloseScheduledTasks();
            props.onStartNativeAutomationSetup!();
          }
          : undefined}
      />
      {props.localLlmSettingsOpen && (
        <LocalLlmSettingsModal
          status={props.localLlmStatus}
          checking={props.checkingLocalLlm}
          baseUrl={props.localSetupBaseUrl}
          apiKey={props.localSetupApiKey}
          saving={props.localSetupSaving}
          error={props.localSetupError}
          models={props.localAgentOptions}
          model={normalizeAgentModel('local', props.localAgentModel, props.localAgentOptions)}
          startingRuntimeId={props.startingLocalRuntimeId}
          installPollingRuntimeId={props.installPollingLocalRuntimeId}
          installingModel={props.installingModel?.model || null}
          onClose={props.onCloseLocalLlmSettings}
          onModelChange={props.onLocalModelChange}
          onBaseUrlChange={props.onLocalBaseUrlChange}
          onApiKeyChange={props.onLocalApiKeyChange}
          onSave={props.onSave || props.onSaveLocalLlmConfig || (() => {})}
          onRefresh={props.onRefresh || props.onRefreshLocalLlmStatus || (() => {})}
          onUseRuntime={props.onUseDiscoveredLocalRuntime}
          onStartRuntime={props.onStartDiscoveredLocalRuntime}
          onInstallRuntime={props.onInstallDiscoveredLocalRuntime}
          onInstallModel={props.onInstallLocalRuntimeModel}
        />
      )}
        <MuseCodeLoginFlow
          open={props.metaModelApiSetupOpen}
          status={props.metaModelApiStatus}
          onClose={props.onCloseMetaModelApiSetup}
          onChanged={props.onRefreshMetaModelApi}
          onOpenInternalBrowser={props.onOpenMetaLoginBrowser}
          onCloseInternalBrowser={props.onCloseMetaLoginBrowser}
        />
      <CortexAccessGate />
      <BuilderPassHost />
      <AutoUpdater enabled={props.autoUpdateEnabled} />
      <BrainBuildObserver />
      <WhatsNewPopup />
      <AppStoreDrawer
        open={props.appStoreOpen}
        onClose={props.onCloseAppStore}
        installedVersions={props.installedVersions}
        skoolOutreachEnabled={props.skoolOutreachEnabled}
        onChange={props.onRefreshInstalledProducts}
        onSkoolOutreachChange={props.onSkoolOutreachChange}
        onOpenInternalBrowser={props.onOpenInternalBrowserFromAppStore}
        onOpenBuilder={props.onOpenBuilderFromAppStore}
        checkoutCompletion={props.appStoreCheckoutCompletion}
        onCheckoutRefreshComplete={props.onFinishAppStoreCheckoutRefresh}
        onOpenCheckout={props.onOpenAppStoreCheckout}
        postizCaptureCompletion={props.postizCaptureCompletion}
        onPostizCaptureConsumed={props.onPostizCaptureConsumed}
        crmOauthCaptureCompletion={props.crmOauthCaptureCompletion}
        onCrmOauthCaptureConsumed={props.onCrmOauthCaptureConsumed}
        crmDesktopError={props.crmDesktopError}
        onCrmDesktopErrorConsumed={props.onCrmDesktopErrorConsumed}
      />
      <GlobalSearch
        open={props.globalSearchOpen}
        onClose={props.onCloseGlobalSearch}
        onOpenConversation={props.onOpenConversationFromRef}
        onOpenWebConversation={props.onOpenWebConversation}
      />
    </>
  );
}

export default ModalsContainer;
