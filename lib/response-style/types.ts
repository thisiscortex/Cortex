import type { EngineKind } from '@/lib/engines/types';

/** A manifest-owned response style, stored by identity rather than copied text. */
export interface ResponseStyleRef {
  appId: string;
  styleId: string;
}

/** Safe metadata returned to the renderer; it deliberately omits entry paths and body text. */
export interface ResponseStyleDefinition {
  id: string;
  appId: string;
  name: string;
  description: string | null;
  commandName: string;
  normalAliases: string[];
}

export interface ResponseStyleSettings {
  /** False means global Normal output. */
  enabled: boolean;
  /** The selected manifest style id, or null for Normal output. */
  selectedStyleId: string | null;
  defaultStyle: ResponseStyleRef | null;
}

/** `off` is retained for an explicit no-injection chat preference. */
export type ResponseStyleOverride = 'inherit' | 'normal' | 'off' | ResponseStyleRef;
export type ResponseStyleSessionOverride = ResponseStyleOverride;

export interface ResponseStyleProviderStatus {
  id: EngineKind;
  name: string;
  supported: boolean;
  reason?: string;
}

export interface ResponseStyleResolution {
  effectiveStyle: ResponseStyleDefinition | null;
  override: ResponseStyleSessionOverride;
  provider: ResponseStyleProviderStatus;
  /** Host-owned current-state guidance for the provider system/developer channel. */
  systemPrompt: string;
}
