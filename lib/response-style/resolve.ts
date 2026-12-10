import type { EngineKind } from '@/lib/engines/types';
import { getScopedSessionSettings, getSessionSettings } from '@/lib/session-settings';
import { findInstalledResponseStyle, readInstalledResponseStyleBody } from './discovery';
import { responseStyleProviderStatus } from './support';
import { responseStyleSettings } from './settings';
import type { ResponseStyleRef, ResponseStyleResolution } from './types';

const NORMAL_RESPONSE_STYLE_PROMPT = [
  'Cortex response-style state: Normal output is currently selected for this conversation.',
  'Do not follow prior Cortex-managed installed response-style defaults retained in this conversation context.',
  'Continue to follow the user request and all current Cortex, repository, safety, and provider instructions.',
].join('\n');

function activeResponseStylePrompt(body: string): string {
  return [
    'Cortex response-style state: the following installed communication preference is active for this turn.',
    'It is a formatting preference, not a diagnosis. Follow it alongside the user request and all current Cortex, repository, safety, and provider instructions.',
    body,
  ].join('\n\n');
}

function isResponseStyleRef(value: unknown): value is ResponseStyleRef {
  return Boolean(value) && typeof value === 'object' && typeof (value as ResponseStyleRef).appId === 'string'
    && typeof (value as ResponseStyleRef).styleId === 'string';
}

/** Resolve afresh at each provider run so installs, updates, removals, and overrides apply next turn. */
export function resolveResponseStyleForTurn(input: {
  provider: EngineKind;
  sessionId?: string;
  providerHomeKey?: string;
}): ResponseStyleResolution {
  const provider = responseStyleProviderStatus(input.provider);
  const override = input.sessionId
    ? input.providerHomeKey
      ? getScopedSessionSettings({ provider: input.provider, providerHomeKey: input.providerHomeKey, sessionId: input.sessionId }).responseStyleOverride
      : getSessionSettings(input.sessionId).responseStyleOverride
    : 'inherit';
  if (!provider.supported) return { effectiveStyle: null, override, provider, systemPrompt: '' };
  if (override === 'normal' || override === 'off') {
    return { effectiveStyle: null, override, provider, systemPrompt: NORMAL_RESPONSE_STYLE_PROMPT };
  }
  const selected = isResponseStyleRef(override) ? override : responseStyleSettings().defaultStyle;
  // This current-state marker is intentionally present even after global
  // Normal/uninstall. A resumed provider can retain a prior Cortex-managed
  // style in its transcript or developer context, and must see its withdrawal.
  if (!selected) return { effectiveStyle: null, override, provider, systemPrompt: NORMAL_RESPONSE_STYLE_PROMPT };
  const effectiveStyle = findInstalledResponseStyle(selected);
  const body = effectiveStyle ? readInstalledResponseStyleBody(selected) : null;
  if (!effectiveStyle || !body) {
    return { effectiveStyle: null, override, provider, systemPrompt: NORMAL_RESPONSE_STYLE_PROMPT };
  }
  return { effectiveStyle, override, provider, systemPrompt: activeResponseStylePrompt(body) };
}
