import { clearTelegramSession, getTelegramCredentialsView, saveTelegramCredentials, TelegramConfigError } from '@/lib/telegram-config';
import { getTelegramBotLogs, getTelegramBotStatus } from '@/lib/telegram-bot-manager';
import { getBotStatus } from '@/lib/bot-manager';
import { loadSettings } from '@/lib/settings';
import { readAppInstallState } from '@/lib/appstore/state';
import { MessengerToolError, type MessengerToolArguments } from './contract';
import { approve, internal, type MessengerAuthority } from './host';
import { redactLoginSecrets } from './redact';
import { accountantAccountIdOf, accountIdOf, readBlacklist, readReplyLimit, readReplyScope, sendMessages, setBlacklist, setReplyLimit, setReplyScope } from './messaging';
import { accountantCompanyDelete, accountantCompanySave, accountantCompanySet, accountantConversationList, accountantConversationNew, accountantConversationSelect, accountantSheetsConnect, accountantSetupApply, accountantSheetsDisconnect, accountantSkillSet, accountantStatus, accountantSync } from './accountant';
import { whatsappContactAdd, whatsappContactPersonaGet, whatsappContactPersonaSet, whatsappContactsList, whatsappConversationChange, whatsappConversationList } from './contacts';
import { whatsappAccountAdd, whatsappAccountRemove, whatsappAccountRename, whatsappAccountsList, whatsappAutoReplySet, whatsappLogout, whatsappLogs, whatsappSetRunning, whatsappStatus } from './whatsapp';
import { reflexEventSet } from './reflex-event';
import { reflexScheduleSet, reflexScheduleStatus } from './reflex-schedule';
import { reflexSessionCreate, reflexSessionStatus, reflexTest, reflexTestStatus, reflexWebhook } from './reflex';

export type { MessengerAuthority } from './host';

/**
 * Executes a validated messenger tool for an authorized turn. Changes go through
 * the same routes the panels call (settings, bot, subscriber, accountant), so
 * validation, entitlement checks and side effects stay in one place. Anything
 * that can message people, register the account email or move data to Google
 * first needs the user's one-shot approval on the turn's permission card.
 */
const LOG_BYTES = 16 * 1024;
const SECRET_FREE = 'Credentials and QR codes are never returned to the agent; the user completes sign-in in the Cortex panel.';

function tail(text: string, lines: number): string {
  return redactLoginSecrets(text).split('\n').slice(-lines).join('\n').slice(-LOG_BYTES);
}

const telegramInstalled = () => readAppInstallState('telegram-autoreply').status === 'installed';

/** Telegram auto-reply is an App Store add-on: nothing may be configured before it is installed. */
function requireTelegramInstalled(): void {
  if (!telegramInstalled()) {
    throw new MessengerToolError('not_installed',
      'Telegram auto-reply is not installed. Ask the user whether to install it now; if they say yes, install it with appstore_install (app id telegram-autoreply, find it with appstore_list) and poll appstore_status until it succeeds. Do not configure it or describe it as set up before that. Nothing changed.', 409);
  }
}

const enabledList = (flags: Record<string, boolean>) => Object.keys(flags).filter((key) => flags[key]).join(', ') || 'none';

async function telegramStatus() {
  if (!telegramInstalled()) {
    return {
      installed: false,
      nextStep: 'Telegram auto-reply is NOT installed. Ask the user whether to install it now. If they say yes, use appstore_list to find id telegram-autoreply, call appstore_install (the user approves on the card), poll appstore_status until it succeeds, then call telegram_status again. Do not describe it as set up or configure anything before that.',
    };
  }
  const settings = loadSettings();
  const status = getTelegramBotStatus();
  const credentials = getTelegramCredentialsView();
  const enabled = (['claude', 'codex'] as const).filter((provider) => settings.telegramAutoReplyProviders[provider]);
  let nextStep = 'Telegram is connected.';
  if (!credentials.configured) {
    nextStep = 'Needs an api_id and api_hash. The owner registers an application at https://my.telegram.org (API development tools) and then telegram_credentials_set stores the pair. api_hash is a secret and is never returned.';
  } else if (!status.running) nextStep = `Stopped${credentials.linked ? '' : ' and not linked'}. Start it with telegram_set_running {running:true}.`;
  else if (status.state === 'qr') nextStep = `Waiting for a scan. The QR code is already showing as a pop-up in the Cortex window (or under Auto-reply → Telegram → Show QR): tell the user to look there and scan it with Telegram → Settings → Devices → Link Desktop Device. ${SECRET_FREE}`;
  else if (status.state === 'password') nextStep = 'Two-step verification: the user types their Telegram cloud password in the Cortex Telegram panel. It is never passed through the agent.';
  else if (status.state !== 'ready') nextStep = `State is ${status.state}. Check again in a few seconds.`;
  if (credentials.configured && !enabled.length) nextStep += ' No auto-reply provider is on: use telegram_auto_reply_set.';
  return {
    installed: true, bot: status, credentials,
    autoReply: { providers: enabled, systemPrompt: settings.telegramSystemPrompt },
    blacklist: readBlacklist('telegram'),
    replyScope: readReplyScope('telegram'),
    replyLimit: readReplyLimit('telegram'),
    nextStep,
  };
}

async function cortexReflexStatus(authority: MessengerAuthority) {
  const value = await internal(authority, '/api/subscriber');
  return {
    enabled: value.enabled, running: value.running, starting: value.starting, providers: value.providers,
    email: value.email, provider: value.provider, registered: value.registered, lastError: value.lastError,
    latestResume: value.latestResume,
    nextStep: value.running
      ? 'Cortex Reflex is listening. To test it end to end: pick a local session (conversation_list) or create one with cortex_reflex_session_create, then run cortex_reflex_test and follow it with cortex_reflex_test_status. cortex_reflex_webhook shows the webhook and curl.'
      : 'Not running. Ask the user whether to turn it on; if yes, cortex_reflex_set (a signed-in provider is required; the user approves on a card). Do not turn it on unasked.',
  };
}

async function setTelegramRunning(authority: MessengerAuthority, running: boolean) {
  if (running === getTelegramBotStatus().running) return { changed: false, ...(await telegramStatus()) };
  if (running) {
    await approve(authority, 'Start Telegram auto-reply?', 'cortex.telegram_set_running start',
      'Telegram will connect to the linked account and may answer incoming messages with the enabled AI providers.',
      'Messenger: Telegram\nAction: start');
  }
  const result = await internal(authority, '/api/telegram-bot', { method: 'POST', body: { action: running ? 'start' : 'stop' } });
  if (running) {
    // The panel shows QR/ready within seconds; report the state it reaches.
    const deadline = Date.now() + 15_000;
    while (Date.now() < deadline && ['loading', 'stopped'].includes(getTelegramBotStatus().state)) {
      await new Promise((resolve) => setTimeout(resolve, 1000));
    }
  }
  return { changed: result.ok !== false, ...(await telegramStatus()) };
}

async function setTelegramAutoReply(authority: MessengerAuthority, args: MessengerToolArguments) {
  const providers = args.providers as Record<string, boolean> | undefined;
  const enabling = providers && Object.values(providers).some(Boolean);
  if (enabling || args.systemPrompt !== undefined) {
    await approve(authority, 'Change Telegram auto-reply?', 'cortex.telegram_auto_reply_set',
      'This controls which AI answers Telegram messages and what it is told to say.',
      [providers ? `Providers: ${Object.entries(providers).map(([name, on]) => `${name}=${on ? 'on' : 'off'}`).join(', ')}` : '',
        args.systemPrompt !== undefined ? `New system prompt:\n${String(args.systemPrompt).slice(0, 1500)}` : ''].filter(Boolean).join('\n'));
  }
  if (enabling) {
    // Only a provider that can answer may be switched on; the panel enforces the same rule.
    const active = ((await internal(authority, '/api/bot/auto-reply-default')).active ?? []) as string[];
    const blocked = Object.entries(providers!).filter(([name, on]) => on && !active.includes(name)).map(([name]) => name);
    if (blocked.length) throw new MessengerToolError('provider_not_signed_in', `${blocked.join(', ')} is not signed in. Ask the user to sign in first; nothing changed.`, 409);
  }
  const body: Record<string, unknown> = {};
  if (providers) body.telegramAutoReplyProviders = providers;
  if (args.systemPrompt !== undefined) body.telegramSystemPrompt = args.systemPrompt;
  await internal(authority, '/api/settings', { method: 'PATCH', body });
  const flags = loadSettings().telegramAutoReplyProviders as Record<string, boolean>;
  return { providers: enabledList(flags), systemPromptChanged: args.systemPrompt !== undefined };
}

export async function runMessengerTool(authority: MessengerAuthority, tool: string, args: MessengerToolArguments): Promise<Record<string, unknown>> {
  switch (tool) {
    case 'whatsapp_status': return whatsappStatus(authority, args);
    case 'whatsapp_contacts_list': return whatsappContactsList(args);
    case 'whatsapp_contact_persona_get': return whatsappContactPersonaGet(args);
    case 'whatsapp_contact_add': return whatsappContactAdd(authority, args);
    case 'whatsapp_contact_persona_set': return whatsappContactPersonaSet(authority, args);
    case 'whatsapp_conversation_list': return whatsappConversationList(args);
    case 'whatsapp_conversation_select': return whatsappConversationChange(authority, args, false);
    case 'whatsapp_conversation_new': return whatsappConversationChange(authority, args, true);
    case 'whatsapp_accounts_list': return whatsappAccountsList();
    case 'whatsapp_account_add': return whatsappAccountAdd(authority, args);
    case 'whatsapp_account_rename': return whatsappAccountRename(args, authority);
    case 'whatsapp_account_remove': return whatsappAccountRemove(authority, args);
    case 'telegram_status': return telegramStatus();
    case 'cortex_reflex_status': return cortexReflexStatus(authority);
    case 'cortex_reflex_webhook': return reflexWebhook(authority, args);
    case 'cortex_reflex_session_create': return reflexSessionCreate(authority, args);
    case 'cortex_reflex_session_status': return reflexSessionStatus(authority, args);
    case 'cortex_reflex_test': return reflexTest(authority, args);
    case 'cortex_reflex_test_status': return reflexTestStatus(args);
    case 'cortex_reflex_schedule_status': return reflexScheduleStatus();
    case 'cortex_reflex_schedule_set': return reflexScheduleSet(authority, args);
    case 'cortex_reflex_event_set': return reflexEventSet(authority, args);
    case 'accountant_status': return accountantStatus(authority, args);
    case 'whatsapp_send_message': return sendMessages(authority, 'whatsapp', args, () => {
      const status = getBotStatus(accountIdOf(args));
      return status.running && status.state === 'ready' ? null : (status.running ? `WhatsApp is not connected yet (state: ${status.state}).` : 'WhatsApp is not running: start it with whatsapp_set_running.');
    });
    case 'telegram_send_message': requireTelegramInstalled(); return sendMessages(authority, 'telegram', args, () => {
      const status = getTelegramBotStatus();
      return status.running && status.state === 'ready' ? null : (status.running ? `Telegram is not connected yet (state: ${status.state}).` : 'Telegram is not running: start it with telegram_set_running.');
    });
    case 'whatsapp_blacklist_set': return setBlacklist(authority, 'whatsapp', args);
    case 'telegram_blacklist_set': requireTelegramInstalled(); return setBlacklist(authority, 'telegram', args);
    case 'whatsapp_reply_scope_set': return setReplyScope(authority, 'whatsapp', args);
    case 'telegram_reply_scope_set': requireTelegramInstalled(); return setReplyScope(authority, 'telegram', args);
    case 'whatsapp_reply_limit_set': return setReplyLimit(authority, 'whatsapp', args);
    case 'telegram_reply_limit_set': requireTelegramInstalled(); return setReplyLimit(authority, 'telegram', args);
    case 'whatsapp_logs': return whatsappLogs(args);
    case 'telegram_logs': requireTelegramInstalled(); return { running: getTelegramBotStatus().running, logs: tail(getTelegramBotLogs(), Number(args.lines ?? 80)) };
    case 'whatsapp_set_running': return whatsappSetRunning(authority, args);
    case 'telegram_set_running': if (args.running === true) requireTelegramInstalled(); return setTelegramRunning(authority, args.running === true);
    case 'whatsapp_logout': return whatsappLogout(authority, args);
    case 'whatsapp_refresh_groups': {
      const accountId = accountantAccountIdOf(args);
      return internal(authority, '/api/accountant/groups', { method: 'POST', body: { accountId } }, 30_000);
    }
    case 'whatsapp_auto_reply_set': return whatsappAutoReplySet(authority, args);
    case 'telegram_auto_reply_set': requireTelegramInstalled(); return setTelegramAutoReply(authority, args);
    case 'telegram_credentials_set': {
      requireTelegramInstalled();
      await approve(authority, 'Store Telegram API credentials?', 'cortex.telegram_credentials_set',
        'Cortex saves this api_id/api_hash pair in an owner-only local file so Telegram auto-reply can sign in.',
        `api_id: ${String(args.apiId)}\napi_hash: ${args.apiHash ? 'provided (hidden)' : 'keep the stored one'}`);
      try {
        return { credentials: saveTelegramCredentials({ apiId: args.apiId, apiHash: args.apiHash ?? '' }) };
      } catch (error) {
        if (error instanceof TelegramConfigError) throw new MessengerToolError('invalid_credentials', error.message);
        throw error;
      }
    }
    case 'telegram_unlink': {
      await approve(authority, 'Unlink Telegram?', 'cortex.telegram_unlink',
        'Cortex stops the Telegram sidecar and forgets the stored login.',
        `Also remove api_id/api_hash: ${args.revokeCredentials === true ? 'yes' : 'no'}`);
      if (getTelegramBotStatus().running) await internal(authority, '/api/telegram-bot', { method: 'POST', body: { action: 'stop' } });
      clearTelegramSession({ revokeCredentials: args.revokeCredentials === true });
      return { credentials: getTelegramCredentialsView() };
    }
    case 'cortex_reflex_set': {
      const flags = args.providers as Record<string, boolean>;
      const any = Object.values(flags).some(Boolean);
      if (any) {
        await approve(authority, 'Turn on Cortex Reflex?', 'cortex.cortex_reflex_set',
          'Cortex registers this account email with the Cortex service so a webhook can resume sessions here.',
          `Providers: ${enabledList(flags)}`);
      }
      const previous = (await internal(authority, '/api/subscriber')).providers as Record<string, boolean>;
      const providers = { claude: previous.claude === true, codex: previous.codex === true, local: previous.local === true, ...flags };
      const value = await internal(authority, '/api/subscriber', {
        method: 'POST', body: { action: Object.values(providers).some(Boolean) ? 'set-providers' : 'stop', providers },
      }, 30_000);
      let latest: Record<string, any> = value;
      if (Object.values(providers).some(Boolean)) {
        // Starting the worker is not instant and can fail after the route answered:
        // report what it settled on, not the moment the process was spawned.
        const deadline = Date.now() + 10_000;
        while (!latest.running && !latest.lastError && Date.now() < deadline) {
          await new Promise((resolve) => setTimeout(resolve, 1000));
          latest = await internal(authority, '/api/subscriber');
        }
      }
      const wanted = Object.values(providers).some(Boolean);
      return {
        running: latest.running === true, starting: latest.starting === true, providers: latest.providers,
        email: latest.email, provider: latest.provider, ...(latest.lastError ? { lastError: latest.lastError } : {}),
        nextStep: !wanted ? 'Cortex Reflex is off.'
          : latest.running ? 'Cortex Reflex is running.'
            : latest.lastError ? `Cortex Reflex did not start: ${latest.lastError} Tell the user; do not retry in a loop.`
              : 'Cortex Reflex is still starting; check cortex_reflex_status in a few seconds and do not claim it is running until it says so.',
      };
    }
    case 'accountant_company_save': return accountantCompanySave(authority, args);
    case 'accountant_setup_apply': return accountantSetupApply(authority, args);
    case 'accountant_company_set': return accountantCompanySet(authority, args);
    case 'accountant_company_conversation_list': return accountantConversationList(authority, args);
    case 'accountant_company_conversation_new': return accountantConversationNew(authority, args);
    case 'accountant_company_conversation_select': return accountantConversationSelect(authority, args);
    case 'accountant_company_delete': return accountantCompanyDelete(authority, args);
    case 'accountant_google_sheets_connect': return accountantSheetsConnect(authority, args);
    case 'accountant_google_sheets_disconnect': return accountantSheetsDisconnect(authority, args);
    case 'accountant_sync': return accountantSync(authority, args);
    case 'accountant_skill_get': return internal(authority, '/api/accountant/skill');
    case 'accountant_skill_set': return accountantSkillSet(authority, args);
    default: throw new MessengerToolError('unknown_tool', 'Unknown messenger tool.', 404);
  }
}
