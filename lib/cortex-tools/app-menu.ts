import type { CortexToolArguments } from './contract';
import { requestSidebarCommand } from './sidebar';

/** Cortex's own macOS menu bar, which Electron main lists, opens and presses (electron/jarvis-live/app-menu.js). */
export async function controlAppMenu(args: CortexToolArguments): Promise<Record<string, unknown>> {
  const { text } = await requestSidebarCommand({ action: 'app_menu', item: args.item, confirm: args.confirm, close: args.close });
  return { result: text };
}

/** The Jarvis HUD switch that refuses Jarvis Live's screen clicks on Cortex; no `blocked` reads it. */
export async function controlClickBlock(args: CortexToolArguments): Promise<Record<string, unknown>> {
  const { blocked } = await requestSidebarCommand({ action: 'click_block', blocked: args.blocked });
  return { blocked };
}
