import { getChatHudMainBridge, type ChatHudReturnTo } from '@/lib/chat-hud';

/**
 * "Turn on Jarvis Live", said to the chat's own voice: end that call, then open
 * the Jarvis HUD. Returns why it could not, or null.
 */
export async function openJarvisLiveFromVoice(returnTo: ChatHudReturnTo | null, endVoice: () => void): Promise<string | null> {
  const open = getChatHudMainBridge()?.openJarvisLive;
  if (!open) return 'Jarvis Live needs the Cortex desktop app window.';
  endVoice();
  try {
    await open(returnTo);
    return null;
  } catch (error) {
    return error instanceof Error ? error.message : String(error);
  }
}
