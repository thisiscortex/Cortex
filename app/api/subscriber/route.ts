import { NextResponse } from 'next/server';
import {
  claudeDesktopRequiredPayload,
  isClaudeDesktopRequiredError,
} from '@/lib/claude-desktop';
import { isCodexCliLoginRequiredError } from '@/lib/codex-cli-auth';
import { clearClaudeCookieCache } from '@/lib/claude';
import { ENGINE_KINDS, type EngineKind } from '@/lib/engines/types';
import { loadSettings, saveSettings } from '@/lib/settings';
import {
  clearSubscriberLastError,
  getLatestResumeEvent,
  getResumeAccountEmail,
  getSubscriberStatus,
  startSubscriber,
  stopSubscriber,
  trackAccountEmails,
} from '@/lib/subscriber-manager';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET() {
  const settings = loadSettings();
  const status = getSubscriberStatus();

  if (
    settings.resumeSubscriberEnabled &&
    !status.running &&
    !status.starting &&
    !status.lastError
  ) {
    startSubscriber(settings.resumeSubscriberProviders).catch(() => {
      // startSubscriber records lastError; UI polling will surface it.
    });
  }

  const lastErrorPayload = status.lastError && isClaudeDesktopRequiredError(status.lastError)
    ? claudeDesktopRequiredPayload(status.lastError)
    : null;

  // Codex's logged-out state is already shown by the Local CLI login banner, so
  // don't surface the raw "Codex auth file not found…" path in the Cortex Reflex
  // area. (The stored status.lastError is left intact so retry logic still sees it.)
  const codexLoggedOut = !!status.lastError && isCodexCliLoginRequiredError(status.lastError);

  return NextResponse.json({
    ...status,
    lastError: codexLoggedOut ? undefined : status.lastError,
    enabled: settings.resumeSubscriberEnabled,
    providers: settings.resumeSubscriberProviders,
    registered: settings.resumeSubscriberRegistered,
    latestResume: getLatestResumeEvent(),
    lastErrorInfo: lastErrorPayload,
  });
}

export async function POST(req: Request) {
  let body: any;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ ok: false, error: 'Invalid JSON body' }, { status: 400 });
  }

  if (body.action === 'start') {
    clearSubscriberLastError();
    const providers = parseResumeProviders(body.providers) || {
      claude: true,
      codex: false,
      meta: false,
      local: false,
      antigravity: false,
      grok: false,
      kimi: false,
    };
    const previous = loadSettings();
    const settings = saveSettings({
      ...previous,
      resumeSubscriberProviders: providers,
    });
    const result = await startSubscriber(providers);
    if (!result.ok) {
      saveSettings(previous);
      return NextResponse.json(resumeErrorPayload(result), { status: 500 });
    }
    return NextResponse.json({
      ok: true,
      ...getSubscriberStatus(),
      enabled: settings.resumeSubscriberEnabled,
      providers: settings.resumeSubscriberProviders,
      accounts: await trackAccountEmails(),
    });
  }

  if (body.action === 'set-providers') {
    const providers = parseResumeProviders(body.providers);
    if (!providers) {
      return NextResponse.json({ ok: false, error: 'providers must include boolean claude/codex values; local is optional and antigravity is read-only' }, { status: 400 });
    }

    clearSubscriberLastError();
    if (body.forceCookieRefresh === true) clearClaudeCookieCache();
    const anyEnabled = ENGINE_KINDS.some((provider) => providers[provider]);
    const previous = loadSettings();
    const settings = saveSettings({
      ...previous,
      resumeSubscriberProviders: providers,
    });
    if (anyEnabled) {
      const result = await startSubscriber(providers);
      if (!result.ok) {
        saveSettings(previous);
        return NextResponse.json(resumeErrorPayload(result), { status: 500 });
      }
    } else {
      stopSubscriber();
    }

    return NextResponse.json({
      ok: true,
      ...getSubscriberStatus(),
      enabled: settings.resumeSubscriberEnabled,
      providers: settings.resumeSubscriberProviders,
      accounts: await trackAccountEmails(),
    });
  }

  if (body.action === 'resolve-email') {
    try {
      if (body.forceCookieRefresh === true) clearClaudeCookieCache();
      const provider = parseProvider(body.provider);
      const resolved = await getResumeAccountEmail(provider);
      return NextResponse.json({ ok: true, ...resolved });
    } catch (err) {
      const error = err instanceof Error ? err.message : String(err);
      return NextResponse.json(resumeErrorPayload({ ok: false, error }), { status: 500 });
    }
  }

  if (body.action === 'stop') {
    clearSubscriberLastError();
    const settings = saveSettings({
      ...loadSettings(),
      resumeSubscriberProviders: { claude: false, codex: false, meta: false, local: false, antigravity: false, grok: false, kimi: false },
    });
    const result = stopSubscriber();
    return NextResponse.json({
      ok: true,
      stopped: result.ok,
      ...getSubscriberStatus(),
      enabled: settings.resumeSubscriberEnabled,
      providers: settings.resumeSubscriberProviders,
    });
  }

  return NextResponse.json({ ok: false, error: 'Unknown action' }, { status: 400 });
}

function resumeErrorPayload(result: { ok: boolean; error?: string }) {
  if (isClaudeDesktopRequiredError(result.error)) {
    return { ok: false, ...claudeDesktopRequiredPayload(result.error) };
  }
  return result;
}

function parseProvider(value: unknown): EngineKind | undefined {
  return ENGINE_KINDS.includes(value as EngineKind) ? value as EngineKind : undefined;
}

function parseResumeProviders(value: unknown): Record<EngineKind, boolean> | null {
  if (!value || typeof value !== 'object') return null;
  const providers = value as Record<string, unknown>;
  if (typeof providers.claude !== 'boolean' || typeof providers.codex !== 'boolean') return null;
  return {
    claude: providers.claude,
    codex: providers.codex,
    meta: false,
    local: providers.local === true,
    antigravity: false,
    grok: false,
    kimi: false,
  };
}
