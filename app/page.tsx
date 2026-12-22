// REVERTED from dynamic loader (Unit 8): ChatPopupSession renders the full
// ChatView, which pulls the git-review closure into its chunk; the packaged
// release contract requires that closure to live only in the main chunk.
import SessionsApp from '@/components/SessionsApp';
import ChatHudShell from '@/components/chat-hud/ChatHudShell';
import JarvisHud from '@/components/chat-hud/JarvisHud';
import DesktopPetWindow from '@/components/pets/DesktopPetWindow';
import ChatPopupShell from '@/components/chat-popup/ChatPopupShell';
import { NativeViewOcclusionProvider } from '@/components/NativeViewOcclusion';
import { parseChatHudTarget } from '@/lib/chat-hud';
import { parseChatPopupTarget } from '@/lib/chat-popup';
import { loadSettings } from '@/lib/settings';
import { reconcileInstalledProductsWithEvidence } from '@/lib/appstore/legacy-install-evidence';

export default async function Page({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const params = await searchParams;

  // The desktop pet is its own transparent Electron renderer. Branch before
  // SessionsApp so the tiny always-on-top surface never inherits workspace
  // state, modals, terminal/browser authority, or background polling.
  if (params.cortexWindow === 'pet') {
    return <DesktopPetWindow />;
  }

  // Behind CORTEX_CHAT_HUD (plans/cortex-chat-hud): the HUD window loads this
  // same route with `?cortexWindow=chat-hud` and mounts only the chat surface
  // — no sidebar, header, terminal, browser, or other workspace chrome. This
  // branches before `SessionsApp` ever mounts, rather than inside it, so the
  // HUD's reduced surface can never accidentally inherit workspace-only state
  // or overlays.
  if (params.cortexWindow === 'chat-hud') {
    const hudSearch = new URLSearchParams();
    for (const [key, value] of Object.entries(params)) {
      const firstValue = Array.isArray(value) ? value[0] : value;
      if (typeof firstValue === 'string') hudSearch.set(key, firstValue);
    }
    // The Jarvis HUD is its own surface: no session, provider or chat view.
    if (hudSearch.get('mode') === 'jarvis') return <JarvisHud />;
    return (
      <NativeViewOcclusionProvider>
        <ChatHudShell initialTarget={parseChatHudTarget(hudSearch.toString())} />
      </NativeViewOcclusionProvider>
    );
  }

  if (params.cortexWindow === 'chat-popup') {
    const popupSearch = new URLSearchParams();
    for (const [key, value] of Object.entries(params)) {
      const firstValue = Array.isArray(value) ? value[0] : value;
      if (typeof firstValue === 'string') popupSearch.set(key, firstValue);
    }
    return <ChatPopupShell initialTarget={parseChatPopupTarget(popupSearch.toString())} />;
  }

  const storedSettings = loadSettings();
  const initialSettings = {
    ...storedSettings,
    installedProducts: reconcileInstalledProductsWithEvidence(storedSettings.installedProducts),
  };

  return (
    <NativeViewOcclusionProvider>
      <SessionsApp initialSettings={initialSettings} />
    </NativeViewOcclusionProvider>
  );
}
