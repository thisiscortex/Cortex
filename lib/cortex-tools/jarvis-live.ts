import { requestSidebarCommand } from './sidebar';

/** A typed "open Jarvis Live". The chat's voice has its own relay tool for this. */
export async function openJarvisLiveTool(): Promise<Record<string, unknown>> {
  await requestSidebarCommand({ action: 'open_jarvis_live' });
  return { state: 'accepted' };
}
