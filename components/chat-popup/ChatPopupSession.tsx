'use client';

import { useTranslations } from 'next-intl';
import { useEffect, useState } from 'react';
import { X } from 'lucide-react';
import ChatView from '@/components/ChatView';
import ComposerQuota from '@/components/composer-quota/ComposerQuota';
import QuotaSwitchBanner from '@/components/composer-quota/QuotaSwitchBanner';
import DiskSpaceBanner from '@/components/disk-warning/DiskSpaceBanner';
import { chatHudAssistantBrandForProvider, chatHudSourceForProvider } from '@/lib/chat-hud';
import { getChatPopupWindowBridge, type ChatPopupTarget } from '@/lib/chat-popup';
import { WorkerTranscriptChatBridge } from '@/components/session-workspace/WorkerTranscriptChatBridge';
import { useChatPopupSession } from './useChatPopupSession';
import styles from './chat-popup.module.css';
import { usePopupControls } from './usePopupControls';
import { PopupComposerActions } from './PopupComposerActions';
import ProviderMcpManager from '@/components/mcp-manager/ProviderMcpManager';
import type { ActionMacroRecording } from '@/components/session-workspace/types';
import { supportsMcpTools } from '@/components/session-workspace/providerInfo';
import { supportsMcpManager } from '@/components/session-workspace/mcpManagerCommands';
import { NativeViewOcclusionProvider } from '@/components/NativeViewOcclusion';
import { recoverSessionOpen } from '@/components/session-workspace/recoverSessionOpen';
import { useChatLockSurfaceFocus } from '@/components/chat-lock/useChatLockSurfaceFocus';

export function ChatPopupSession({ target }: { target: ChatPopupTarget }) {
  const ui = useTranslations('interfaceLabels');
  useChatLockSurfaceFocus(target, () => { void getChatPopupWindowBridge()?.close().catch(() => {}); });
  const controls = usePopupControls(target);
  const [macro, setMacro] = useState<ActionMacroRecording | null>(null);
  const [manager, setManager] = useState<'mcp' | 'plugins' | null>(null);
  const session = useChatPopupSession(target, {
    model: controls.catalog?.model, reasoning: controls.catalog?.reasoning,
    browserMemory: macro ? `Cortex desktop action macro attachment:\nName: ${macro.name}\nReplay using the computer-control MCP replay_recording tool with this exact name. Use get_recording to inspect its steps before adapting it.` : undefined,
  });
  useEffect(() => {
    void getChatPopupWindowBridge()?.ready(target).catch(() => {});
  }, [target.provider, target.slug, target.sessionId]);
  useEffect(() => {
    const bridge = getChatPopupWindowBridge();
    const pendingKind = session.pendingApproval?.kind === 'question' ? 'question' : session.pendingApproval ? 'approval' : session.pendingQuestion ? 'question' : null;
    void bridge?.setAttention(pendingKind).catch(() => {});
    return () => { void bridge?.setAttention(null).catch(() => {}); };
  }, [session.pendingApproval?.id, session.pendingQuestion]);

  return (
    <NativeViewOcclusionProvider><main className={styles.shell} data-chat-popup="true">
      {session.workerUrl ? (
        <WorkerTranscriptChatBridge
          url={session.workerUrl}
          conversationKey={`${target.provider}:${target.slug}:${target.sessionId}`}
          navigationEpoch={0}
          sendEpoch={session.sendEpoch}
          onSnapshot={session.onWorkerSnapshot}
          onReadError={session.onWorkerReadError}
        />
      ) : null}
      <ChatView
        surface="chat-popup"
        title={session.title}
        meta={target.provider}
        source={chatHudSourceForProvider(target.provider)}
        assistantBrand={chatHudAssistantBrandForProvider(target.provider)}
        provider={target.provider}
        composerFooter={<ComposerQuota provider={target.provider} model={controls.catalog?.model} responding={session.responding || session.observing} />}
        composerNotice={<><DiskSpaceBanner responding={session.responding || session.observing} /><QuotaSwitchBanner provider={target.provider} model={controls.catalog?.model} responding={session.responding || session.observing}
          conversationKey={`${target.provider}:${target.slug}:${target.sessionId}`}
          switchDisabled={session.responding || session.observing || session.settling || session.loading || !controls.metadata || !controls.catalog}
          onSwitch={getChatPopupWindowBridge()?.continueTo ? async (provider) => {
            const result = await getChatPopupWindowBridge()!.continueTo!(provider, session.title);
            if (!result.ok) throw Object.assign(new Error('Continuation failed.'), { code: result.code });
          } : undefined} /></>}
        messages={session.messages}
        hasEarlierMessages={session.hasEarlierMessages}
        loadingEarlierMessages={session.loadingEarlierMessages}
        onLoadEarlierMessages={session.loadEarlierMessages}
        loading={session.loading}
        error={session.error || controls.error}
        errorContext={session.error ? { message: session.error, operation: 'Open session', provider: target.provider,
          url: session.url + '?provider=' + target.provider, slug: target.slug, sessionId: target.sessionId } : null}
        onSelfFixError={session.transcriptError ? async (signal) => {
          await recoverSessionOpen(target.provider, session.url + '?provider=' + target.provider, signal);
          signal.throwIfAborted();
          await session.refresh();
          return 'Session catalog refreshed and exact session readback succeeded.';
        } : undefined}
        responding={session.responding || session.observing}
        observingExternalTurn={session.observing}
        composerDisabled={session.observing || session.settling || session.loading || controls.saving || !controls.metadata || !controls.catalog}
        transcriptWarnings={session.warning ? [session.warning] : undefined}
        sessionMetadataReady={!session.loading}
        conversationKey={`${target.provider}:${target.slug}:${target.sessionId}`}
        chatDisabledReason={session.observing ? 'Working in another Cortex window.' : undefined}
        attachmentsEnabled
        voiceCwd={controls.metadata?.cwd ?? undefined}
        permissionMode={controls.metadata?.settings.permissionMode}
        permissionModeDisabled={controls.saving}
        onPermissionModeChange={(permissionMode, options) => controls.updateSettings({ permissionMode }, options?.resetPermissions)}
        ponytailMode={controls.metadata?.settings.ponytailMode}
        skills={controls.skills}
        onRefreshSkills={() => void controls.refreshSkills()}
        onOpenMcp={supportsMcpManager(target.provider) ? () => setManager('mcp') : undefined}
        onOpenPlugin={supportsMcpTools(target.provider) ? () => setManager('plugins') : undefined}
        computerMacroContext={macro ? { count: 1, label: macro.name, detail: `${macro.steps?.length ?? 0} steps`, onClear: () => setMacro(null) } : null}
        composerActions={<PopupComposerActions target={target} controls={controls} busy={session.responding || session.observing || session.settling} macro={macro} onMacro={setMacro} />}
        onSendMessage={session.send}
        onStopStreaming={session.stop}
        pendingApproval={session.pendingApproval}
        onApprovalDecision={async (decision, answers) => {
          if (await session.decideApproval(decision, answers)) void controls.refreshSettings();
        }}
        headerActions={(
          <>
          {session.error ? (
            <button type="button" className="browser-quick-btn" onClick={() => { void session.refresh(); }} aria-label={ui('reloadConversationHistory')} title={ui('retryLoadingSavedHistory')}>
              {ui('reloadHistory')}
            </button>
          ) : null}
          <button type="button" className="browser-quick-btn" onClick={() => { void getChatPopupWindowBridge()?.close(); }} aria-label={ui('closePopup')} title={ui('closePopup')}>
            <X className="quick-icon" size={17} strokeWidth={2.3} aria-hidden="true" />
          </button>
          </>
        )}
      />
      {manager && (target.provider === 'antigravity' || supportsMcpTools(target.provider)) && <ProviderMcpManager provider={target.provider === 'local' ? 'codex' : target.provider} open initialView={manager} onClose={() => { setManager(null); void controls.refreshSkills(); }} />}
    </main></NativeViewOcclusionProvider>
  );
}
