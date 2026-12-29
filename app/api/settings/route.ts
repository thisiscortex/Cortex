import { changeBlacklist, REPLY_MODES } from '@/lib/messengers/contacts';
import { isValidReplyLimit, replyLimitBounds } from '@/lib/messengers/reply-limit';
import { isMessengerApp } from '@/lib/messengers/runtime';
import { readAppInstallState } from '@/lib/appstore/state';
import { startLegacyTravelFlightsMigration } from '@/lib/appstore/legacy-travel-flights';
import { ensureDopaminePluginSafety } from '@/lib/dopamine/plugin-safety';
import { ACTIVE_PRODUCT_PROFILE } from '@/lib/product/profile';
import { NextResponse } from 'next/server';
import { clearToggleOffStopFiles } from '@/lib/computer-control-preference';
import { reportServerError } from '@/lib/observability/server';
import { isPermissionMode } from '@/lib/permission-mode';
import { getSelectableAgentModelCatalog } from '@/lib/agent-models';
import { normalizeAgentModel, normalizeReasoning } from '@/lib/agent-config';
import { loadSettings, saveSettings, normalizeMemorySettings, FONT_SCALE_OPTIONS } from '@/lib/settings';
import { KNOWN_PRODUCT_IDS, TELEGRAM_AUTOREPLY_PRODUCT_ID } from '@/lib/appstore';
import { getTelegramBotStatus, stopTelegramBot } from '@/lib/telegram-bot-manager';
import { enginePackageFor } from '@/lib/appstore/package-source';
import { ENGINE_KINDS, type EngineKind } from '@/lib/engines';
import { isWhatsAppAgentProvider } from '@/lib/messengers/providers';
import { metaModelApiFeatureEnabled } from '@/lib/meta-model-api/config';
import { appendInstallLog } from '@/lib/install-log';
import { requireProductEntitlement } from '@/lib/appstore-entitlement';
import { updateActiveCortexRealtimePrompt } from '@/lib/voice/codex-realtime-session';
import {
  MAX_CORTEX_VOICE_PROMPT_CHARS,
  normalizeCortexVoicePrompt,
  normalizeRealtimePersona,
} from '@/lib/voice/persona';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET() {
  // Every launch upgrades old managed/plugin-cache launchers offline. Per-turn
  // provider overrides independently disable any plugin that cannot be verified.
  ensureDopaminePluginSafety();
  // Every UI launch reads settings first, which makes this the one place a
  // legacy Travel Flights install is noticed without the Store being opened.
  // Disk-only and a no-op once migrated; the install itself runs detached.
  void startLegacyTravelFlightsMigration();
  return NextResponse.json(loadSettings());
}

export async function PATCH(req: Request) {
  let body: any;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: 'Invalid JSON body' }, { status: 400 });
  }

  const current = loadSettings();
  const next = { ...current };

  if ('autoReplyEnabled' in body) {
    if (typeof body.autoReplyEnabled !== 'boolean') {
      return NextResponse.json({ error: 'autoReplyEnabled must be a boolean' }, { status: 400 });
    }
    next.autoReplyEnabled = body.autoReplyEnabled;
    next.autoReplyProviderChosen = true;
    const preferred = next.defaultProvider === 'codex' ? 'codex' : 'claude';
    next.autoReplyProviders = {
      claude: body.autoReplyEnabled && preferred === 'claude',
      codex: body.autoReplyEnabled && preferred === 'codex',
      meta: false,
      local: false,
      antigravity: false,
      grok: false,
      kimi: false,
    };
  }

  if ('autoReplyProviders' in body) {
    const providers = body.autoReplyProviders;
    if (!providers || typeof providers !== 'object') {
      return NextResponse.json({ error: 'autoReplyProviders must be an object' }, { status: 400 });
    }
    next.autoReplyProviders = { ...next.autoReplyProviders };
    // Any explicit choice, including "off", stops the first-start default.
    next.autoReplyProviderChosen = true;
    for (const provider of ENGINE_KINDS) {
      if (provider in providers) {
        if (typeof providers[provider] !== 'boolean') {
          return NextResponse.json(
            { error: `autoReplyProviders.${provider} must be a boolean` },
            { status: 400 },
          );
        }
        if (!isWhatsAppAgentProvider(provider) && providers[provider] === true) {
          return NextResponse.json(
            { error: 'That provider is unavailable for WhatsApp auto-replies.' },
            { status: 409 },
          );
        }
        next.autoReplyProviders[provider] = providers[provider];
      }
    }
  }

  if ('whatsappSystemPrompt' in body) {
    if (typeof body.whatsappSystemPrompt !== 'string' || !body.whatsappSystemPrompt.trim()) {
      return NextResponse.json({ error: 'whatsappSystemPrompt must be a non-empty string' }, { status: 400 });
    }
    if (body.whatsappSystemPrompt.length > 4000) {
      return NextResponse.json({ error: 'whatsappSystemPrompt must be 4000 characters or fewer' }, { status: 400 });
    }
    next.whatsappSystemPrompt = body.whatsappSystemPrompt;
  }

  for (const key of ['whatsappReplyMode', 'telegramReplyMode'] as const) {
    if (!(key in body)) continue;
    if (!REPLY_MODES.includes(body[key])) {
      return NextResponse.json({ error: `${key} must be "all" or "only"` }, { status: 400 });
    }
    next[key] = body[key];
  }

  for (const [key, field] of [
    ['whatsappMaxReplies', 'maxReplies'], ['telegramMaxReplies', 'maxReplies'],
    ['whatsappReplyWindowMinutes', 'windowMinutes'], ['telegramReplyWindowMinutes', 'windowMinutes'],
  ] as const) {
    if (!(key in body)) continue;
    if (!isValidReplyLimit(field, body[key])) {
      const { min, max } = replyLimitBounds(field);
      return NextResponse.json({ error: `${key} must be a whole number from ${min} to ${max}` }, { status: 400 });
    }
    next[key] = body[key];
  }

  for (const [key, platform] of [
    ['whatsappBlacklist', 'whatsapp'], ['telegramBlacklist', 'telegram'],
    ['whatsappAllowlist', 'whatsapp'], ['telegramAllowlist', 'telegram'],
  ] as const) {
    if (!(key in body)) continue;
    try {
      next[key] = changeBlacklist(platform, [], { set: body[key] });
    } catch (error) {
      return NextResponse.json({ error: error instanceof Error ? error.message : `${key} is invalid` }, { status: 400 });
    }
  }

  if ('telegramAutoReplyProviders' in body) {
    const providers = body.telegramAutoReplyProviders;
    if (!providers || typeof providers !== 'object') {
      return NextResponse.json({ error: 'telegramAutoReplyProviders must be an object' }, { status: 400 });
    }
    next.telegramAutoReplyProviders = { ...next.telegramAutoReplyProviders };
    for (const provider of ENGINE_KINDS) {
      if (provider in providers) {
        if (typeof providers[provider] !== 'boolean') {
          return NextResponse.json(
            { error: `telegramAutoReplyProviders.${provider} must be a boolean` },
            { status: 400 },
          );
        }
        if (provider !== 'claude' && provider !== 'codex' && providers[provider] === true) {
          return NextResponse.json(
            { error: 'Telegram auto-replies support Claude and Codex only.' },
            { status: 409 },
          );
        }
        next.telegramAutoReplyProviders[provider] = providers[provider];
      }
    }
  }

  if ('telegramSystemPrompt' in body) {
    if (typeof body.telegramSystemPrompt !== 'string' || !body.telegramSystemPrompt.trim()) {
      return NextResponse.json({ error: 'telegramSystemPrompt must be a non-empty string' }, { status: 400 });
    }
    if (body.telegramSystemPrompt.length > 4000) {
      return NextResponse.json({ error: 'telegramSystemPrompt must be 4000 characters or fewer' }, { status: 400 });
    }
    next.telegramSystemPrompt = body.telegramSystemPrompt;
  }

  if ('cortexVoicePrompt' in body) {
    if (body.cortexVoicePrompt !== null && typeof body.cortexVoicePrompt !== 'string') {
      return NextResponse.json({ error: 'cortexVoicePrompt must be a string or null' }, { status: 400 });
    }
    if (typeof body.cortexVoicePrompt === 'string' && body.cortexVoicePrompt.length > MAX_CORTEX_VOICE_PROMPT_CHARS) {
      return NextResponse.json(
        { error: `cortexVoicePrompt must be ${MAX_CORTEX_VOICE_PROMPT_CHARS} characters or fewer` },
        { status: 400 },
      );
    }
    next.cortexVoicePrompt = normalizeCortexVoicePrompt(body.cortexVoicePrompt);
  }

  if ('defaultRealtimeVoicePersona' in body) {
    if (body.defaultRealtimeVoicePersona !== 'cortex' && body.defaultRealtimeVoicePersona !== 'jarvis') {
      return NextResponse.json(
        { error: 'defaultRealtimeVoicePersona must be cortex or jarvis' },
        { status: 400 },
      );
    }
    next.defaultRealtimeVoicePersona = normalizeRealtimePersona(body.defaultRealtimeVoicePersona);
  }

  if ('voiceProvider' in body) {
    if (body.voiceProvider !== 'codex' && body.voiceProvider !== 'claude') {
      return NextResponse.json({ error: 'voiceProvider must be codex or claude' }, { status: 400 });
    }
    next.voiceProvider = body.voiceProvider;
  }

  if ('voiceExecutorModel' in body) {
    if (body.voiceExecutorModel !== 'balanced' && body.voiceExecutorModel !== 'session') {
      return NextResponse.json({ error: 'voiceExecutorModel must be balanced or session' }, { status: 400 });
    }
    next.voiceExecutorModel = body.voiceExecutorModel;
  }

  if ('defaultProvider' in body) {
    if (!ENGINE_KINDS.includes(body.defaultProvider as EngineKind)) {
      return NextResponse.json({ error: `defaultProvider must be one of: ${ENGINE_KINDS.join(', ')}` }, { status: 400 });
    }
    if (body.defaultProvider === 'meta' && !metaModelApiFeatureEnabled()) {
      return NextResponse.json({ error: `Meta has not been turned on for this ${ACTIVE_PRODUCT_PROFILE.marketingName} app yet.` }, { status: 409 });
    }
    next.defaultProvider = body.defaultProvider;
  }

  if ('computerControl' in body) {
    if (typeof body.computerControl !== 'boolean') {
      return NextResponse.json({ error: 'computerControl must be a boolean' }, { status: 400 });
    }
    next.computerControl = body.computerControl;
  }

  if ('permissionMode' in body) {
    if (!isPermissionMode(body.permissionMode)) {
      return NextResponse.json({ error: 'permissionMode must be default, plan, approve-all, or full' }, { status: 400 });
    }
    next.permissionMode = body.permissionMode;
  }

  if ('autoUpdateEnabled' in body) {
    if (typeof body.autoUpdateEnabled !== 'boolean') {
      return NextResponse.json({ error: 'autoUpdateEnabled must be a boolean' }, { status: 400 });
    }
    next.autoUpdateEnabled = body.autoUpdateEnabled;
  }

  if ('promptSuggestionsEnabled' in body) {
    if (typeof body.promptSuggestionsEnabled !== 'boolean') {
      return NextResponse.json({ error: 'promptSuggestionsEnabled must be a boolean' }, { status: 400 });
    }
    next.promptSuggestionsEnabled = body.promptSuggestionsEnabled;
  }

  if ('agentModelByProvider' in body) {
    const models = body.agentModelByProvider;
    if (!models || typeof models !== 'object') {
      return NextResponse.json({ error: 'agentModelByProvider must be an object' }, { status: 400 });
    }
    next.agentModelByProvider = { ...next.agentModelByProvider };
    next.agentReasoningByProvider = { ...next.agentReasoningByProvider };
    for (const provider of ENGINE_KINDS) {
      if (!(provider in models)) continue;
      const model = models[provider];
      const catalog = await getSelectableAgentModelCatalog(provider);
      if (typeof model !== 'string' || !catalog.models.some((option) => option.value === model && !option.disabled)) {
        return NextResponse.json(
          { error: `agentModelByProvider.${provider} must be a supported model` },
          { status: 400 },
        );
      }
      next.agentModelByProvider[provider] = normalizeAgentModel(provider, model, catalog.models, catalog.activeModel);
      next.agentReasoningByProvider[provider] = normalizeReasoning(
        provider,
        next.agentModelByProvider[provider],
        next.agentReasoningByProvider[provider],
        catalog.models,
      );
    }
  }

  if ('agentReasoningByProvider' in body) {
    const reasoning = body.agentReasoningByProvider;
    if (!reasoning || typeof reasoning !== 'object') {
      return NextResponse.json({ error: 'agentReasoningByProvider must be an object' }, { status: 400 });
    }
    next.agentReasoningByProvider = { ...next.agentReasoningByProvider };
    for (const provider of ENGINE_KINDS) {
      if (!(provider in reasoning)) continue;
      const level = reasoning[provider];
      const catalog = await getSelectableAgentModelCatalog(provider);
      const model = normalizeAgentModel(
        provider,
        next.agentModelByProvider[provider],
        catalog.models,
        catalog.activeModel,
      );
      const normalized = normalizeReasoning(provider, model, level, catalog.models);
      if (typeof level !== 'string' || normalized !== level) {
        return NextResponse.json(
          { error: `agentReasoningByProvider.${provider} must be supported by the selected model` },
          { status: 400 },
        );
      }
      next.agentReasoningByProvider[provider] = normalized;
    }
  }

  if ('agentFastModeByProvider' in body) {
    const fastModes = body.agentFastModeByProvider;
    if (!fastModes || typeof fastModes !== 'object' || Array.isArray(fastModes)) {
      return NextResponse.json({ error: 'agentFastModeByProvider must be an object' }, { status: 400 });
    }
    next.agentFastModeByProvider = { ...next.agentFastModeByProvider };
    for (const provider of ENGINE_KINDS) {
      if (!(provider in fastModes)) continue;
      const enabled = fastModes[provider];
      if (typeof enabled !== 'boolean') {
        return NextResponse.json(
          { error: `agentFastModeByProvider.${provider} must be a boolean` },
          { status: 400 },
        );
      }
      if (!enabled) {
        next.agentFastModeByProvider[provider] = false;
        continue;
      }
      if (provider !== 'claude' && provider !== 'codex') {
        return NextResponse.json(
          { error: `agentFastModeByProvider.${provider} is not supported` },
          { status: 409 },
        );
      }
      const catalog = await getSelectableAgentModelCatalog(provider);
      const selectedModel = normalizeAgentModel(
        provider,
        next.agentModelByProvider[provider],
        catalog.models,
        catalog.activeModel,
      );
      const selected = catalog.models.find((option) => option.value === selectedModel && !option.disabled);
      if (!selected?.fastMode) {
        return NextResponse.json(
          { error: `Fast mode is not available for the selected ${provider} model` },
          { status: 409 },
        );
      }
      next.agentFastModeByProvider[provider] = true;
    }
  }

  if ('fontScale' in body) {
    if (!(FONT_SCALE_OPTIONS as readonly number[]).includes(body.fontScale)) {
      return NextResponse.json(
        { error: `fontScale must be one of ${FONT_SCALE_OPTIONS.join(', ')}` },
        { status: 400 },
      );
    }
    next.fontScale = body.fontScale;
  }

  if ('conversationGraphExtractor' in body) {
    if (body.conversationGraphExtractor !== 'local' && body.conversationGraphExtractor !== 'llm') {
      return NextResponse.json(
        { error: 'conversationGraphExtractor must be local or llm' },
        { status: 400 },
      );
    }
    next.conversationGraphExtractor = body.conversationGraphExtractor;
  }

  if ('memory' in body) {
    if (!body.memory || typeof body.memory !== 'object') {
      return NextResponse.json({ error: 'memory must be an object' }, { status: 400 });
    }
    for (const key of ['enabled', 'autoExtract'] as const) {
      if (key in body.memory && typeof body.memory[key] !== 'boolean') {
        return NextResponse.json({ error: `memory.${key} must be a boolean` }, { status: 400 });
      }
    }
    for (const key of ['maxInjected', 'halfLifeDays'] as const) {
      if (key in body.memory && typeof body.memory[key] !== 'number') {
        return NextResponse.json({ error: `memory.${key} must be a number` }, { status: 400 });
      }
    }
    // normalizeMemorySettings (called by saveSettings) does the clamping.
    next.memory = normalizeMemorySettings({ ...next.memory, ...body.memory });
  }

  if ('installedProducts' in body) {
    const products = body.installedProducts;
    if (!products || typeof products !== 'object') {
      return NextResponse.json({ error: 'installedProducts must be an object' }, { status: 400 });
    }
    next.installedProducts = { ...next.installedProducts };
    for (const [id, installed] of Object.entries(products as Record<string, unknown>)) {
      if (typeof installed !== 'boolean') {
        return NextResponse.json(
          { error: `installedProducts.${id} must be a boolean` },
          { status: 400 },
        );
      }
      if (isMessengerApp(id) && installed === false && readAppInstallState(id).status !== 'absent') {
        return NextResponse.json({ error: 'Remove the messenger through the App Store lifecycle.', code: 'messenger_lifecycle_required' }, { status: 409 });
      }
      const genericApp = !KNOWN_PRODUCT_IDS.has(id) && enginePackageFor(id).handled;
      if (!KNOWN_PRODUCT_IDS.has(id) && !genericApp) {
        return NextResponse.json(
          { error: `installedProducts.${id} is not a known product` },
          { status: 400 },
        );
      }
    }
    const newInstalls = Object.entries(products as Record<string, unknown>)
      .filter(([id, installed]) => installed === true && !current.installedProducts[id])
      .map(([id]) => id);
    if (newInstalls.length > 0) {
      try {
        for (const id of newInstalls) await requireProductEntitlement(id);
      } catch (error) {
        const coded = error as Error & { code?: string };
        return NextResponse.json(
          { error: coded.message, code: coded.code || 'subscription_required' },
          { status: coded.code === 'subscription_unavailable' ? 503 : 402 },
        );
      }
    }
    for (const [id, installed] of Object.entries(products as Record<string, unknown>)) {
      if (installed === true && isMessengerApp(id) && readAppInstallState(id).status !== 'installed') {
        return NextResponse.json({ error: 'Install the messenger runtime from the App Store first.', code: 'messenger_runtime_missing' }, { status: 409 });
      }
      const wasInstalled = !!current.installedProducts[id];
      if (installed) next.installedProducts[id] = true;
      else {
        delete next.installedProducts[id];
        if (id === 'skool-social') next.skoolOutreachEnabled = false;
        if (id === TELEGRAM_AUTOREPLY_PRODUCT_ID) {
          // The Telegram sidecar replies as the user's own account. Uninstalling
          // removes its panel, so leaving the process running would keep it
          // answering with no visible way to stop it. Stop it and clear its
          // providers; the stored login is kept for a re-install (unlink from
          // the panel, or DELETE /api/telegram-bot/credentials, forgets it).
          if (getTelegramBotStatus().running) stopTelegramBot();
          next.telegramAutoReplyProviders = ENGINE_KINDS.reduce((out, provider) => {
            out[provider] = false;
            return out;
          }, {} as Record<EngineKind, boolean>);
        }
      }
      if (installed !== wasInstalled) {
        appendInstallLog(id, installed ? 'install' : 'uninstall', 'succeeded');
      }
    }
  }

  if ('skoolOutreachEnabled' in body) {
    if (typeof body.skoolOutreachEnabled !== 'boolean') {
      return NextResponse.json({ error: 'skoolOutreachEnabled must be a boolean' }, { status: 400 });
    }
    if (body.skoolOutreachEnabled === true && next.installedProducts['skool-social'] !== true) {
      return NextResponse.json({ error: 'Install Skool Social before enabling outreach.' }, { status: 409 });
    }
    next.skoolOutreachEnabled = body.skoolOutreachEnabled;
  }

  try {
    const settings = saveSettings(next);
    if (body.computerControl === true) clearToggleOffStopFiles();
    if ('cortexVoicePrompt' in body) {
      // Persistence is authoritative. A failed live refresh leaves the saved
      // prompt ready for the next call instead of rolling user data back.
      await updateActiveCortexRealtimePrompt(settings.cortexVoicePrompt).catch(() => 0);
    }
    return NextResponse.json(settings);
  } catch (err) {
    reportServerError(err, { operation: 'request', route: '/api/settings', method: 'PATCH' });
    const message = err instanceof Error ? err.message : String(err);
    return NextResponse.json({ error: `Could not save settings: ${message}` }, { status: 500 });
  }
}
