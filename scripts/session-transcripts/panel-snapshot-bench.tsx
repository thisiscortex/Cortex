import React from 'react';
import { createRoot } from 'react-dom/client';
import { NextIntlClientProvider } from 'next-intl';
import en from '../../messages/en.json';
import { AppStoreDrawer } from '../../components/session-workspace/AppStoreDrawer';
import BotControl from '../../components/BotControl';
import { WebConversationPopup } from '../../components/WebConversationPopup';
import InternalBrowser from '../../components/InternalBrowser';
import QuickTerminal from '../../components/QuickTerminal';
import UsageView from '../../components/UsageView';
import SettingsModal from '../../components/SettingsModal';
import { NativeViewOcclusionProvider } from '../../components/NativeViewOcclusion';

const host = document.createElement('main');
document.body.append(host);
const root = createRoot(host);
const wait = (ms = 0) => new Promise<void>((resolve) => { setTimeout(resolve, ms); });
const noop = () => {};
const asyncNoop = async () => {};

function scrub(html: string): string {
  return html
    .replace(/\sdata-reactroot="[^"]*"/g, '')
    .replace(/\sdata-reactid="[^"]*"/g, '')
    .replace(/\sdata-react-checksum="[^"]*"/g, '');
}

interface PanelResult {
  html: string;
  textLength: number;
  error?: string;
}

async function mountPanel(name: string, node: React.ReactNode): Promise<PanelResult> {
  try {
    root.render(
      <NextIntlClientProvider locale="en" messages={en} timeZone="UTC">
        <NativeViewOcclusionProvider>{node}</NativeViewOcclusionProvider>
      </NextIntlClientProvider>,
    );
    // Let effects settle (failed fetches land in error/empty states, which is
    // deterministic for a fixed sandbox with no backend).
    await wait(800);
    const html = scrub(host.innerHTML);
    const textLength = (host.textContent ?? '').length;
    root.render(null as unknown as React.ReactElement);
    await wait(50);
    return { html, textLength };
  } catch (error) {
    return {
      html: '',
      textLength: 0,
      error: error instanceof Error ? error.stack || error.message : String(error),
    };
  }
}

async function run() {
  const panels: Record<string, PanelResult> = {};
  const noopAsync = async () => {};
  const launcherRef = { current: null as HTMLButtonElement | null };

  panels['appstore-drawer-open'] = await mountPanel(
    'appstore-drawer-open',
    <AppStoreDrawer
      open
      onClose={noop}
      installedVersions={{}}
      skoolOutreachEnabled={false}
      onChange={asyncNoop}
      onSkoolOutreachChange={asyncNoop}
      onOpenInternalBrowser={asyncNoop}
      checkoutCompletion={0}
      onCheckoutRefreshComplete={noop}
      onOpenCheckout={noop}
      postizCaptureCompletion={null}
      onPostizCaptureConsumed={noop}
      crmOauthCaptureCompletion={null}
      onCrmOauthCaptureConsumed={noop}
      crmDesktopError={null}
      onCrmDesktopErrorConsumed={noop}
      onOpenBuilder={noop}
    />,
  );

  panels['bot-control-all-on'] = await mountPanel(
    'bot-control-all-on',
    <BotControl
      whatsappVisible
      accountantInstalled
      telegramVisible
      gmailVisible
      remoteResumeVisible
      activeLocalSession={null}
      accountRefreshSignal={0}
    />,
  );

  panels['web-conversation-popup'] = await mountPanel(
    'web-conversation-popup',
    <WebConversationPopup
      source="gemini"
      active
      open
      requestedConversation={null}
      activeKey={null}
      mainChatBusy={false}
      unconfirmedConversationKeys={{}}
      onClose={noop}
      onOpenConversation={noop}
      onOpenLogin={noopAsync}
      onOpenInternalBrowser={noopAsync}
      onToggleUsage={noop}
      launcherRef={launcherRef}
    />,
  );

  panels['internal-browser-home'] = await mountPanel(
    'internal-browser-home',
    <InternalBrowser />,
  );

  panels['quick-terminal-idle'] = await mountPanel(
    'quick-terminal-idle',
    <QuickTerminal owner="benchmark" cwd="/tmp" onEmpty={noop} />,
  );

  panels['usage-view-open'] = await mountPanel(
    'usage-view-open',
    <UsageView open onClose={noop} />,
  );

  panels['settings-modal'] = await mountPanel(
    'settings-modal',
    <SettingsModal
      initialCategoryId={undefined}
      onClose={noop}
      fontScale={1}
      onChangeFontScale={noop}
      onStartAutoKeySetup={noopAsync}
      voiceFilter="cinematic"
      realtimeVoiceSettings={{} as any}
      permissionMode="default"
      onChangePermissionMode={async () => {}}
      onOpenGoogleConsent={noopAsync}
    />,
  );

  return { ok: true, panels };
}

run().then((result) => {
  (window as any).__panelSnapshotBenchResult = result;
});
