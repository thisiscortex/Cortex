import { stripBrowserMemory } from './browser-memory';
import { DOPAMINE_CURRENT_DIR } from './paths';
import { ensureDopaminePluginSafety } from './dopamine/plugin-safety';

export const DOPAMINE_CLAUDE_PLUGIN_ID = 'dopamine-hyperliquid@dopamine-trading';
export const DOPAMINE_CODEX_PLUGIN_DISABLE = `plugins.${DOPAMINE_CLAUDE_PLUGIN_ID}.enabled=false`;

/** Only the current visible user message can activate trading capabilities.
 * Generic coin/chart requests, hidden browser context and previous turns do not. */
export function mentionsTradingSkill(prompt: string): boolean {
  const visible = stripBrowserMemory(prompt);
  return /(?:^|[^\p{L}\p{N}_-])(?:dopamine[- ]trading|dopamine[- ]hyperliquid|ai[- ]trader)(?=$|[^\p{L}\p{N}_-])/iu.test(visible);
}

/** Runtime overrides participate in the Codex client-pool key. A return to an
 * unrelated prompt must use a client without the global trading plugin. */
export function codexTradingSkillConfig(prompt: string): string[] {
  return mentionsTradingSkill(prompt) && ensureDopaminePluginSafety().codexSafe
    ? [`plugins.${DOPAMINE_CLAUDE_PLUGIN_ID}.enabled=true`] : [
    // Codex's -c key parser splits raw dotted segments; TOML-style quotes
    // become part of the plugin id and fail to disable the installed plugin.
    DOPAMINE_CODEX_PLUGIN_DISABLE,
  ];
}

export function tradingSkillEnvironment(prompt: string): Record<string, string> {
  return mentionsTradingSkill(prompt) ? { DOPAMINE_HYPERLIQUID_ROOT: DOPAMINE_CURRENT_DIR } : {};
}

/** A CLI-scoped override also protects users with a stale, auto-launching
 * plugin cache. Preserve approval hooks and never change user settings on disk. */
export function claudeTradingSkillSettings(prompt: string, baseSettings = '{}'): string {
  const settings = JSON.parse(baseSettings);
  if (!mentionsTradingSkill(prompt) || !ensureDopaminePluginSafety().claudeSafe) {
    settings.enabledPlugins = {
      ...settings.enabledPlugins,
      [DOPAMINE_CLAUDE_PLUGIN_ID]: false,
    };
  }
  return JSON.stringify(settings);
}
