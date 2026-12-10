import { randomUUID } from 'crypto';
import { getAgentModelCatalog, resolveAgentTurnConfig } from '@/lib/agent-models';
import { ENGINE_KINDS, type EngineKind } from '@/lib/engines/types';
import { loadSettings } from '@/lib/settings';
import type { CouncilMember } from './types';

export interface CouncilRoster {
  members: CouncilMember[];
  chairman: CouncilMember;
}

// One provider row for the pre-run picker: whether it's connected, and the
// live model list the user can choose from.
export interface CouncilProviderInfo {
  provider: EngineKind;
  available: boolean;
  models: Array<{ value: string; label: string }>;
  activeModel: string;
  reason?: string;
}

// An explicit, user-chosen roster sent from the picker. Each member names a
// provider and (optionally) which of its models to use.
export interface CouncilSelection {
  members: Array<{ provider: EngineKind; model?: string }>;
  chairman?: EngineKind | null;
}

// List every local provider with its connection state and live model catalog,
// so the UI can let the user pick who sits on the council before a run. A
// provider is "available" only when its catalog came live from the CLI
// (`source === 'provider'`); a fallback catalog means the CLI isn't installed,
// isn't logged in, or otherwise couldn't answer — those are shown disabled.
// Cap each provider probe so one slow/hanging CLI can't stall the whole picker.
const PROVIDER_PROBE_TIMEOUT_MS = 8_000;

export async function listCouncilProviders(): Promise<CouncilProviderInfo[]> {
  return Promise.all(
    ENGINE_KINDS.map(async (provider): Promise<CouncilProviderInfo> => {
      try {
        const catalog = await withTimeout(getAgentModelCatalog(provider), PROVIDER_PROBE_TIMEOUT_MS);
        const models = catalog.models
          // Drop the 1M-context "[1m]" variants from the council picker: a single
          // Q&A turn rarely needs them and they cost/latency more.
          .filter((m) => !m.disabled && !/\[1m\]/i.test(m.value))
          .map((m) => ({ value: m.value, label: m.label }));
        // If the provider's default happened to be a filtered-out [1m] model,
        // fall back to the first remaining model so the picker's default is valid.
        const activeModel = models.some((m) => m.value === catalog.activeModel)
          ? catalog.activeModel
          : models[0]?.value ?? '';
        const available = catalog.source === 'provider' && models.length > 0 && !!activeModel;
        return {
          provider,
          available,
          models,
          activeModel,
          reason: available ? undefined : (catalog.error || 'Not connected'),
        };
      } catch (e: any) {
        const reason = e?.message === 'timeout' ? 'Timed out' : (e?.message || 'Unavailable');
        return { provider, available: false, models: [], activeModel: '', reason };
      }
    }),
  );
}

function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T> {
  return Promise.race([
    promise,
    new Promise<T>((_, reject) => {
      const t = setTimeout(() => reject(new Error('timeout')), ms);
      t.unref?.();
    }),
  ]);
}

// Options that come from where the Council was asked for, not from the roster
// picker.
export interface CouncilRosterOptions {
  // Provider of the chat turn that started the Council (council_run from a
  // normal chat). It always sits on the council and chairs it unless the
  // caller names another chairman, so "ask every provider" from a Codex chat
  // is chaired by Codex and from a Claude chat by Claude.
  sessionProvider?: EngineKind;
}

// Resolve the roster to actually run. With an explicit `selection` (from the
// picker or a council_run call) only those providers/models run; otherwise it
// falls back to the saved council settings, then to every connected provider.
// Members whose turn config can't be resolved are dropped. Every member is a
// local provider.
export async function resolveCouncilRoster(
  selection?: CouncilSelection,
  options: CouncilRosterOptions = {},
): Promise<CouncilRoster> {
  const settings = loadSettings();
  const explicit = !!selection?.members.length;
  const anchor = options.sessionProvider ?? settings.defaultProvider;

  let requested: Array<{ provider: EngineKind; model?: string }>;
  if (selection && explicit) {
    requested = dedupeByProvider(selection.members);
  } else {
    const providers = settings.council.members.length ? settings.council.members : [...ENGINE_KINDS];
    requested = dedupeByProvider([{ provider: anchor }, ...providers.map((provider) => ({ provider }))]);
  }

  const resolveMember = async ({ provider, model }: { provider: EngineKind; model?: string }, connectedOnly: boolean): Promise<CouncilMember | null> => {
    try {
      const config = await resolveAgentTurnConfig(
        provider,
        model ?? settings.agentModelByProvider[provider],
        settings.agentReasoningByProvider[provider],
      );
      // A fallback catalog means the CLI is missing or signed out, and a live
      // catalog with no model (Local with no model loaded) cannot answer either.
      // An implicit "every provider" roster skips both instead of showing the
      // user a member that can only fail; the anchor provider is the one asking, so it stays.
      if (connectedOnly && (config.catalog.source !== 'provider' || !config.model) && provider !== anchor) return null;
      return { id: randomUUID(), provider, model: config.model, reasoning: config.reasoning };
    } catch {
      return null;
    }
  };

  const resolved = await Promise.all(requested.map((entry) => resolveMember(entry, !explicit)));
  const members = resolved.filter((m): m is CouncilMember => m !== null);
  if (!members.length) {
    throw new Error('No local providers are available for the council. Pick at least one connected provider.');
  }

  const chairmanProvider = selection?.chairman ?? options.sessionProvider ?? settings.council.chairman ?? settings.defaultProvider;
  // A named chairman (or the asking chat's provider) chairs even when the
  // caller left it off the member list: it then only synthesizes.
  const chairman = members.find((m) => m.provider === chairmanProvider)
    ?? (selection?.chairman || options.sessionProvider ? await resolveMember({ provider: chairmanProvider }, false) : null)
    ?? members[0];

  return { members, chairman };
}

function dedupeByProvider(
  entries: Array<{ provider: EngineKind; model?: string }>,
): Array<{ provider: EngineKind; model?: string }> {
  const seen = new Set<EngineKind>();
  const out: Array<{ provider: EngineKind; model?: string }> = [];
  for (const entry of entries) {
    if (!ENGINE_KINDS.includes(entry.provider) || seen.has(entry.provider)) continue;
    seen.add(entry.provider);
    out.push(entry);
  }
  return out;
}
