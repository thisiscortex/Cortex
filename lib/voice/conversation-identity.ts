import { createHash } from 'node:crypto';
import path from 'node:path';
import type { EngineKind } from '@/lib/engines/types';
import { ACTIVE_PRODUCT_ID } from '@/lib/product/profile';
import type { ProductId } from '@/lib/product/types';

const PROVIDER_HOME_KEY_MAX_CHARS = 256;
const SESSION_ID_MAX_CHARS = 512;
const CWD_MAX_CHARS = 4_096;
const CONTROL_CHARS = /[\u0000-\u001f\u007f]/;

/** Stable owner of voice continuity. Realtime thread/session ids are transport
 * details and deliberately do not appear here. */
export interface VoiceConversationIdentity {
  readonly productId: ProductId;
  readonly provider: EngineKind;
  readonly providerHomeKey: string;
  readonly sessionId: string;
  readonly cwd: string;
}

function boundedIdentityPart(value: unknown, label: string, maxChars: number): string {
  if (typeof value !== 'string') throw new Error(`${label} must be a string`);
  const normalized = value.trim();
  if (!normalized || normalized.length > maxChars || CONTROL_CHARS.test(normalized)) {
    throw new Error(`${label} is invalid`);
  }
  return normalized;
}

export function createVoiceConversationIdentity(input: {
  productId?: ProductId;
  provider: EngineKind;
  providerHomeKey: unknown;
  sessionId: unknown;
  cwd: unknown;
}): VoiceConversationIdentity {
  const productId = input.productId ?? ACTIVE_PRODUCT_ID;
  if (productId !== 'cortex' && productId !== 'w3i') throw new Error('Voice product identity is invalid');
  const cwd = boundedIdentityPart(input.cwd, 'Voice conversation cwd', CWD_MAX_CHARS);
  return Object.freeze({
    productId,
    provider: input.provider,
    providerHomeKey: boundedIdentityPart(
      input.providerHomeKey,
      'Voice provider home identity',
      PROVIDER_HOME_KEY_MAX_CHARS,
    ),
    sessionId: boundedIdentityPart(input.sessionId, 'Voice session identity', SESSION_ID_MAX_CHARS),
    cwd: path.resolve(cwd),
  });
}

export function voiceConversationKey(identity: VoiceConversationIdentity): string {
  return `vc1_${createHash('sha256').update([
    identity.productId,
    identity.provider,
    identity.providerHomeKey,
    identity.sessionId,
    identity.cwd,
  ].join('\0'), 'utf8').digest('base64url')}`;
}

export function sameVoiceConversationIdentity(
  left: VoiceConversationIdentity,
  right: VoiceConversationIdentity,
): boolean {
  return left.productId === right.productId
    && left.provider === right.provider
    && left.providerHomeKey === right.providerHomeKey
    && left.sessionId === right.sessionId
    && left.cwd === right.cwd;
}

export function voiceConversationIdentityWithSession(
  identity: VoiceConversationIdentity,
  sessionId: unknown,
): VoiceConversationIdentity {
  return createVoiceConversationIdentity({ ...identity, sessionId });
}
