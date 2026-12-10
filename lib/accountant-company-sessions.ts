import fs from 'fs';
import path from 'path';
import { accountantScope } from './accountant-scope';
import { getEngine } from './engines';
import { locateMetadataSessionCwd } from './session-metadata/resolve';
import { LEGACY_WHATSAPP_ACCOUNT_ID, whatsappAccountPaths, whatsappSessionKey } from './messengers/whatsapp-accounts';
import { cwdToSlug, findSlugForSession } from './sessions';
import { readMessengerSessions, writeMessengerSessions } from './messengers/session-map';
import { isWhatsAppAgentProvider, type WhatsAppAgentProvider } from './messengers/providers';

export type AccountantCompanySession = { provider: WhatsAppAgentProvider; sessionId: string; slug: string };
export type AccountantConversationCandidate = AccountantCompanySession & {
  title: string;
  mtime: number;
  active: boolean;
  previous: boolean;
};

function sessionIdentity(entry: unknown) {
  const value = entry as Record<string, unknown> | null | undefined;
  const { provider, sessionId } = value ?? {};
  if (!isWhatsAppAgentProvider(provider) || typeof sessionId !== 'string' || !sessionId) return null;
  return { provider, sessionId } as Pick<AccountantCompanySession, 'provider' | 'sessionId'>;
}

export function resetAccountantCompanySession(input: {
  accountId: string;
  company: { slug: string; groupId: string; companyName: string; provider: string };
  expectedSessionId: string;
}): boolean {
  const { accountId, company, expectedSessionId } = input;
  const file = whatsappAccountPaths(accountId).sessionsFile;
  const sessions = readMessengerSessions(file);
  const key = whatsappSessionKey(accountId, company.groupId);
  const current = sessions[key] as Record<string, unknown> | undefined;
  const previous = sessionIdentity(current);
  if (!previous || previous.sessionId !== expectedSessionId
    || (current?.companySlug && current.companySlug !== company.slug)) return false;
  sessions[key] = {
    name: company.companyName, groupId: key, companySlug: company.slug,
    provider: company.provider || previous.provider, sessionId: null, previousCompanySession: previous,
  };
  writeMessengerSessions(file, sessions);
  return true;
}

function realDir(dir: string): string {
  try { return fs.realpathSync(dir); } catch { return dir; }
}

function sameDirectory(left: string, right: string): boolean {
  return path.resolve(realDir(left)) === path.resolve(realDir(right));
}

function locateSession(provider: WhatsAppAgentProvider, sessionId: string): { cwd: string; slug: string } | null {
  const engine = getEngine(provider);
  for (const project of engine.listProjects()) {
    if (!project.sessions.some((session) => session.sessionId === sessionId)) continue;
    const cwd = locateMetadataSessionCwd(provider, project.slug, sessionId, {
      locateTranscript: engine.getSessionFilePath,
    }).cwd;
    if (cwd) return { cwd, slug: project.slug };
  }
  return null;
}

export function listAccountantConversationCandidates(input: {
  accountId: string;
  company: { slug: string; groupId: string; provider: string };
}): AccountantConversationCandidate[] {
  const { accountId, company } = input;
  const sessions = readMessengerSessions(whatsappAccountPaths(accountId).sessionsFile);
  const entry = sessions[whatsappSessionKey(accountId, company.groupId)] as Record<string, unknown> | undefined;
  if (entry?.companySlug && entry.companySlug !== company.slug) return [];
  const current = sessionIdentity(entry);
  const previous = sessionIdentity(entry?.previousCompanySession);
  const mappedProvider = isWhatsAppAgentProvider(entry?.provider) ? entry.provider : current?.provider;
  const provider = isWhatsAppAgentProvider(company.provider) ? company.provider : mappedProvider;
  if (!provider) return [];
  const engine = getEngine(provider);
  const workdir = path.join(accountantScope(accountId).companiesDir, company.slug);
  const result: AccountantConversationCandidate[] = [];
  const seen = new Set<string>();
  let scanned = 0;
  projects: for (const project of engine.listProjects()) {
    for (const session of project.sessions) {
      scanned += 1;
      if (scanned > 500) break projects;
      if (!session.sessionId || session.sessionId.length > 256) continue;
      if (seen.has(session.sessionId)) continue;
      const located = locateMetadataSessionCwd(provider, project.slug, session.sessionId, {
        locateTranscript: engine.getSessionFilePath,
      }).cwd;
      if (!located || !sameDirectory(located, workdir)) continue;
      seen.add(session.sessionId);
      result.push({
        provider,
        slug: project.slug,
        sessionId: session.sessionId,
        title: String(session.title || 'Accountant conversation').trim().slice(0, 160),
        mtime: Number.isFinite(session.mtime) ? session.mtime : 0,
        active: current?.provider === provider && current.sessionId === session.sessionId,
        previous: previous?.provider === provider && previous.sessionId === session.sessionId,
      });
    }
  }
  return result.sort((left, right) => right.mtime - left.mtime).slice(0, 50);
}

export function selectAccountantCompanySession(input: {
  accountId: string;
  company: { slug: string; groupId: string; companyName: string; provider: string };
  provider: WhatsAppAgentProvider;
  sessionId: string;
  expectedSessionId: string | null;
}): 'selected' | 'session_changed' | 'session_not_found' | 'wrong_project' | 'wrong_provider' {
  const { accountId, company, provider, sessionId, expectedSessionId } = input;
  const file = whatsappAccountPaths(accountId).sessionsFile;
  const sessions = readMessengerSessions(file);
  const key = whatsappSessionKey(accountId, company.groupId);
  const entry = sessions[key] as Record<string, unknown> | undefined;
  if (entry?.companySlug && entry.companySlug !== company.slug) return 'session_changed';
  const current = sessionIdentity(entry);
  if ((current?.sessionId ?? null) !== expectedSessionId) return 'session_changed';
  const mappedProvider = isWhatsAppAgentProvider(entry?.provider) ? entry.provider : current?.provider;
  const expectedProvider = isWhatsAppAgentProvider(company.provider) ? company.provider : mappedProvider;
  if (!expectedProvider || provider !== expectedProvider) return 'wrong_provider';
  const located = locateSession(provider, sessionId);
  if (!located) return 'session_not_found';
  const workdir = path.join(accountantScope(accountId).companiesDir, company.slug);
  if (!sameDirectory(located.cwd, workdir)) return 'wrong_project';
  if (current?.provider === provider && current.sessionId === sessionId) return 'selected';
  const displaced = current || sessionIdentity(entry?.previousCompanySession);
  const keepPrevious = displaced && !(displaced.provider === provider && displaced.sessionId === sessionId);
  sessions[key] = {
    name: company.companyName,
    groupId: key,
    companySlug: company.slug,
    provider,
    sessionId,
    ...(keepPrevious ? { previousCompanySession: displaced } : {}),
  };
  writeMessengerSessions(file, sessions);
  return 'selected';
}

/**
 * The active Cortex session each company group's Accountant agent replies in,
 * keyed by company slug, so the dashboard can reopen it in the main workspace.
 * A company without a session yet (no message handled) is simply absent.
 */
export function getAccountantCompanySessions(
  companies: ReadonlyArray<{ slug: string; groupId: string }>,
  accountId = LEGACY_WHATSAPP_ACCOUNT_ID,
  previous = false,
): Record<string, AccountantCompanySession> {
  const scope = accountantScope(accountId);
  let sessions: Record<string, { provider?: unknown; sessionId?: unknown }> = {};
  try {
    sessions = JSON.parse(fs.readFileSync(whatsappAccountPaths(scope.accountId).sessionsFile, 'utf8')) || {};
  } catch {
    return {};
  }
  const result: Record<string, AccountantCompanySession> = {};
  for (const company of companies) {
    const entry = sessions[whatsappSessionKey(scope.accountId, company.groupId)] as Record<string, unknown> | undefined;
    if (entry?.companySlug && entry.companySlug !== company.slug) continue;
    const identity = sessionIdentity(previous ? entry?.previousCompanySession : entry);
    if (!identity) continue;
    const { provider, sessionId } = identity;
    const workdir = realDir(path.join(scope.companiesDir, company.slug));
    const slug = (provider === 'claude' ? findSlugForSession(sessionId) : null) || cwdToSlug(workdir);
    result[company.slug] = { provider, sessionId, slug };
  }
  return result;
}
