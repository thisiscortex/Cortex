import { claudeCliAuthStatusAsync } from '@/lib/claude-cli-auth';
import { codexCliAuthStatusAsync } from '@/lib/codex-cli-auth';
import { agyAuthStatus } from '@/lib/antigravity-cli-auth';
import { grokAuthStatus } from '@/lib/grok-cli-auth';
import { metaAccessMode } from '@/lib/meta-model-api/access-mode';
import { museCodeStatus } from '@/lib/meta-model-api/muse-code-host';
import { loadSettings, saveSettings, type Settings } from '@/lib/settings';
import type { EngineKind } from '@/lib/engines/types';
import { WHATSAPP_AGENT_PROVIDERS, type WhatsAppAgentProvider } from './providers';

/** The providers the WhatsApp auto-reply panel offers, in fallback order. */
const AUTO_REPLY_PROVIDERS = WHATSAPP_AGENT_PROVIDERS;
type AutoReplyProvider = WhatsAppAgentProvider;

export type AutoReplyDefaultResult =
  | { picked: AutoReplyProvider }
  | { picked: null; reason: 'already-chosen' | 'no-active-provider' };

function hasAutoReplyProvider(settings: Settings): boolean {
  return AUTO_REPLY_PROVIDERS.some((provider) => settings.autoReplyProviders[provider]);
}

async function isActive(provider: AutoReplyProvider): Promise<boolean> {
  try {
    if (provider === 'claude') return (await claudeCliAuthStatusAsync()).loggedIn;
    if (provider === 'codex') return (await codexCliAuthStatusAsync()).loggedIn;
    if (provider === 'antigravity') return (await agyAuthStatus()).loggedIn;
    if (provider === 'grok') return (await grokAuthStatus()).loggedIn;
    return metaAccessMode() === 'subscription' && (await museCodeStatus()).connected;
  } catch {
    return false;
  }
}

/** Providers that can answer right now through their own subscription login. */
export async function listActiveAutoReplyProviders(): Promise<AutoReplyProvider[]> {
  const checks = await Promise.all(AUTO_REPLY_PROVIDERS.map((provider) => isActive(provider)));
  return AUTO_REPLY_PROVIDERS.filter((_, index) => checks[index]);
}

/** The user's default provider first, then the fixed WhatsApp provider order. */
function candidates(defaultProvider: EngineKind): AutoReplyProvider[] {
  const preferred = AUTO_REPLY_PROVIDERS.find((provider) => provider === defaultProvider);
  return preferred
    ? [preferred, ...AUTO_REPLY_PROVIDERS.filter((provider) => provider !== preferred)]
    : [...AUTO_REPLY_PROVIDERS];
}

async function pickDefault(): Promise<AutoReplyDefaultResult> {
  const settings = loadSettings();
  if (settings.autoReplyProviderChosen || hasAutoReplyProvider(settings)) {
    return { picked: null, reason: 'already-chosen' };
  }
  for (const provider of candidates(settings.defaultProvider)) {
    if (!(await isActive(provider))) continue;
    // The auth checks can take seconds; never overwrite a choice the user
    // made in the meantime.
    const current = loadSettings();
    if (current.autoReplyProviderChosen || hasAutoReplyProvider(current)) {
      return { picked: null, reason: 'already-chosen' };
    }
    const autoReplyProviders = { ...current.autoReplyProviders };
    for (const name of AUTO_REPLY_PROVIDERS) autoReplyProviders[name] = name === provider;
    saveSettings({ ...current, autoReplyProviders, autoReplyProviderChosen: true });
    console.log(`[whatsapp] First start: auto-reply provider set to ${provider}.`);
    return { picked: provider };
  }
  // Leave the choice open so a later start can pick once a provider signs in.
  return { picked: null, reason: 'no-active-provider' };
}

declare global {
  // eslint-disable-next-line no-var
  var __autoReplyDefaultInFlight: Promise<AutoReplyDefaultResult> | undefined;
}

/**
 * On the first WhatsApp start, enable one signed-in provider when the user has
 * never chosen one, so incoming messages are answered without a manual step.
 * Concurrent callers (bot IPC and the panel) share one run.
 */
export function ensureAutoReplyDefaultProvider(): Promise<AutoReplyDefaultResult> {
  global.__autoReplyDefaultInFlight ||= pickDefault().finally(() => {
    global.__autoReplyDefaultInFlight = undefined;
  });
  return global.__autoReplyDefaultInFlight;
}
