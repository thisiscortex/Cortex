import { getAgentModelOption, type AgentModelOption } from './agent-config';
import { isChatGptWebModel } from './chatgpt-web-app/model-slug';
import type { EngineKind, FastModeTurnConfig } from './engines/types';

/**
 * Resolve Cortex's saved provider preference against the final model selected
 * for this turn. Callers must run voice/model policy first and pass the live
 * selectable catalog; fallback rows deliberately have no Fast capability.
 */
export function resolveFastModeTurnConfig(input: {
  provider: EngineKind;
  model: string;
  enabled: boolean;
  models: AgentModelOption[];
}): FastModeTurnConfig | undefined {
  const option = getAgentModelOption(input.provider, input.model, input.models);

  if (input.provider === 'claude') {
    // Do not send a setting unknown to an older/unverified CLI. When the live
    // probe succeeds, at least one reviewed Opus row carries this capability;
    // then explicit false safely prevents an unsupported selected model from
    // inheriting a user-global Fast preference and auto-switching to Opus.
    if (!input.models.some((model) => !!model.fastMode)) return undefined;
    return { provider: 'claude', enabled: input.enabled && !!option?.fastMode };
  }

  if (input.provider === 'codex') {
    // GPT x Codex owns ChatGPT Web request routing. Keep its historical tier
    // behavior and never send a native Codex service-tier override to it.
    if (isChatGptWebModel(input.model)) return undefined;
    // `serviceTierForTurn` is a versioned app-server field. Only use it after
    // the live probe proved this CLI exposes a valid Fast service tier.
    if (!input.models.some((model) => !!model.fastMode?.serviceTier)) return undefined;
    const serviceTier = input.enabled ? option?.fastMode?.serviceTier?.trim() : '';
    return { provider: 'codex', serviceTier: serviceTier || 'default' };
  }

  return undefined;
}
