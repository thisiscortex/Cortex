import { isPonytailMode, ponytailSupportedForProvider, type PonytailMode } from '@/lib/ponytail';
import { normalizeChromeDevToolsTarget, type ChromeDevToolsTarget } from '@/lib/chrome-devtools-target';
import { reaSupportedForProvider } from '@/lib/rea';
import type { EngineKind } from '@/lib/engines/types';
import type { SessionSettings } from '@/lib/session-settings';
import { effectiveComputerBackend, isComputerBackend, type ComputerBackend } from '@/lib/computer-backend';

/**
 * Settings an agent may change on its own session through the `cortex` MCP.
 *
 * `permissionMode` is deliberately absent: letting the model that is subject to
 * a permission mode pick a looser one would defeat the approval system. Voice
 * and persona settings are absent because they have no meaning for a text turn.
 */
export const AGENT_SETTABLE_KEYS = [
  'computerControl', 'computerBackend', 'obsidian', 'capforge', 'rea', 'ponytailMode', 'chromeDevToolsTarget',
] as const;
export type AgentSettableKey = (typeof AGENT_SETTABLE_KEYS)[number];

export type AgentSettingsPatch = Partial<{
  computerControl: boolean;
  computerBackend: ComputerBackend;
  obsidian: boolean;
  capforge: boolean;
  rea: boolean;
  ponytailMode: PonytailMode;
  chromeDevToolsTarget: ChromeDevToolsTarget;
}>;

export class SessionSettingsToolError extends Error {
  constructor(readonly code: string, message: string, readonly status = 400) {
    super(message);
  }
}

const BOOLEAN_KEYS = ['computerControl', 'obsidian', 'capforge', 'rea'] as const;

/** Rejects unknown keys and wrong types; never coerces. */
export function parseSettingsPatch(raw: unknown, provider: EngineKind): AgentSettingsPatch {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    throw new SessionSettingsToolError('invalid_arguments', 'Arguments must be an object.');
  }
  const input = raw as Record<string, unknown>;
  const unknown = Object.keys(input).filter((key) => !(AGENT_SETTABLE_KEYS as readonly string[]).includes(key));
  if (unknown.length) {
    throw new SessionSettingsToolError(
      'setting_not_allowed',
      `Not settable by the agent: ${unknown.join(', ')}. Allowed: ${AGENT_SETTABLE_KEYS.join(', ')}.`,
    );
  }
  const patch: AgentSettingsPatch = {};
  for (const key of BOOLEAN_KEYS) {
    if (input[key] === undefined) continue;
    if (typeof input[key] !== 'boolean') throw new SessionSettingsToolError('invalid_arguments', `${key} must be a boolean.`);
    patch[key] = input[key] as boolean;
  }
  if (input.computerBackend !== undefined) {
    if (!isComputerBackend(input.computerBackend)) {
      throw new SessionSettingsToolError('invalid_arguments', 'computerBackend must be cua, deskdive, openai, or skydive-reverse.');
    }
    if (effectiveComputerBackend(provider, input.computerBackend) !== input.computerBackend) {
      throw new SessionSettingsToolError('unsupported_provider', `${input.computerBackend} is not available in a ${provider} session.`);
    }
    patch.computerBackend = input.computerBackend;
  }
  if (input.ponytailMode !== undefined) {
    if (!isPonytailMode(input.ponytailMode)) {
      throw new SessionSettingsToolError('invalid_arguments', 'ponytailMode must be off, lite, full, or ultra.');
    }
    if (input.ponytailMode !== 'off' && !ponytailSupportedForProvider(provider)) {
      throw new SessionSettingsToolError('unsupported_provider', 'Ponytail is not supported for this provider yet.');
    }
    patch.ponytailMode = input.ponytailMode;
  }
  if (input.chromeDevToolsTarget !== undefined) {
    if (input.chromeDevToolsTarget !== 'isolated' && input.chromeDevToolsTarget !== 'cortex') {
      throw new SessionSettingsToolError('invalid_arguments', 'chromeDevToolsTarget must be isolated or cortex.');
    }
    patch.chromeDevToolsTarget = normalizeChromeDevToolsTarget(input.chromeDevToolsTarget);
  }
  if (patch.rea === true && !reaSupportedForProvider(provider)) {
    throw new SessionSettingsToolError('unsupported_provider', 'REA is supported for Claude, Codex, Meta and Local sessions only.');
  }
  if (Object.keys(patch).length === 0) {
    throw new SessionSettingsToolError('invalid_arguments', 'Provide at least one setting to change.');
  }
  return patch;
}

/** Only the entries that would actually change, as `key: before → after`. */
export function describeChanges(
  patch: AgentSettingsPatch,
  current: Pick<SessionSettings, AgentSettableKey>,
): string[] {
  return (Object.keys(patch) as AgentSettableKey[])
    .filter((key) => patch[key] !== current[key])
    .map((key) => `${key}: ${String(current[key])} → ${String(patch[key])}`);
}

export function pickAgentSettings(settings: SessionSettings): Pick<SessionSettings, AgentSettableKey> {
  return {
    computerControl: settings.computerControl,
    computerBackend: settings.computerBackend,
    obsidian: settings.obsidian,
    capforge: settings.capforge,
    rea: settings.rea,
    ponytailMode: settings.ponytailMode,
    chromeDevToolsTarget: settings.chromeDevToolsTarget,
  };
}
