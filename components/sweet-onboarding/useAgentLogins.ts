import { useCallback, useEffect, useRef, useState } from 'react';

export type AgentProvider = 'claude' | 'codex';
export type AgentLogins = Readonly<Record<AgentProvider, boolean>>;

const POLL_MS = 3_000;
const STATUS_ROUTES: Readonly<Record<AgentProvider, string>> = Object.freeze({
  claude: '/api/claude-cli/status',
  codex: '/api/codex-cli/status',
});

async function fetchLogin(provider: AgentProvider): Promise<boolean> {
  try {
    const response = await fetch(STATUS_ROUTES[provider], { cache: 'no-store' });
    const body = await response.json().catch(() => null) as { loggedIn?: unknown } | null;
    return response.ok && body?.loggedIn === true;
  } catch {
    return false;
  }
}

/**
 * Claude/Codex CLI sign-in state for onboarding, independent of which chat is
 * open. Fetched while `active` (and every few seconds while `polling`) so a
 * choice can be made synchronously inside the click that needs the result.
 */
export function useAgentLogins(active: boolean, polling: boolean): AgentLogins | null {
  const [logins, setLogins] = useState<AgentLogins | null>(null);
  const inFlightRef = useRef(false);

  const refresh = useCallback(async () => {
    if (inFlightRef.current) return;
    inFlightRef.current = true;
    try {
      const [claude, codex] = await Promise.all([fetchLogin('claude'), fetchLogin('codex')]);
      setLogins({ claude, codex });
    } finally {
      inFlightRef.current = false;
    }
  }, []);

  useEffect(() => {
    if (!active) return;
    void refresh();
    if (!polling) return;
    const timer = setInterval(() => void refresh(), POLL_MS);
    return () => clearInterval(timer);
  }, [active, polling, refresh]);

  return logins;
}

const isAgentProvider = (value: string): value is AgentProvider => value === 'claude' || value === 'codex';

/**
 * Which provider onboarding should use, or null when the user must connect one
 * first. Jarvis speaks through Codex realtime, so it always needs Codex; text
 * works with any connected provider, preferring the one already selected.
 * A selected provider other than Claude/Codex is left to that chat's own gate.
 */
export function pickOnboardingProvider(mode: 'jarvis' | 'text', active: string, logins: AgentLogins): string | null {
  if (mode === 'jarvis') {
    if (!logins.codex) return null;
    return isAgentProvider(active) && logins[active] ? active : 'codex';
  }
  if (!isAgentProvider(active)) return active;
  if (logins[active]) return active;
  if (logins.claude) return 'claude';
  if (logins.codex) return 'codex';
  return null;
}
