import { findInstalledResponseStyle, listInstalledResponseStyles } from './discovery';
import { responseStyleSettings } from './settings';
import type { ResponseStyleOverride } from './types';
import { listSkills } from '@/lib/skills';
import type { EngineKind } from '@/lib/engines/types';

export type ResponseStyleCommand = { kind: 'normal' | 'off' | 'on' | 'status' | 'invalid' | 'collision' | 'ambiguous'; appId: string; styleId: string; commandName: string };

/** Direct user commands only; quoted text and task-bearing messages never match. */
export function parseResponseStyleCommand(message: string, provider: EngineKind): ResponseStyleCommand | null {
  const value = message.trim().toLowerCase();
  const styles = listInstalledResponseStyles();
  for (const style of styles) {
    const command = `/${style.commandName}`;
    const base = { appId: style.appId, styleId: style.id, commandName: style.commandName };
    if (style.normalAliases.includes(value)) {
      return styles.filter((candidate) => candidate.normalAliases.includes(value)).length > 1
        ? { kind: 'ambiguous', ...base }
        : { kind: 'normal', ...base };
    }
    const exactCommand = value === command || value.startsWith(`${command} `);
    if (!exactCommand) continue;
    if (styles.filter((candidate) => candidate.commandName === style.commandName).length > 1) return { kind: 'ambiguous', ...base };
    if (listSkills(provider).some((skill) => skill.name === style.commandName)) return { kind: 'collision', ...base };
    if (value === command || value === `${command} on`) return { kind: 'on', ...base };
    if (value === `${command} off`) return { kind: 'off', ...base };
    if (value === `${command} status`) return { kind: 'status', ...base };
    if (value.startsWith(`${command} `)) return { kind: 'invalid', ...base };
  }
  return null;
}

export function responseStyleOverrideForCommand(command: ResponseStyleCommand): ResponseStyleOverride | null {
  if (command.kind === 'normal' || command.kind === 'off') return command.kind;
  if (command.kind === 'status' || command.kind === 'invalid' || command.kind === 'collision' || command.kind === 'ambiguous') return null;
  const selected = responseStyleSettings().defaultStyle;
  if (selected?.appId === command.appId && selected.styleId === command.styleId) return 'inherit';
  const style = findInstalledResponseStyle({ appId: command.appId, styleId: command.styleId });
  return style ? { appId: style.appId, styleId: style.id } : null;
}
