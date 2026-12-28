import { getAccountantConfigSnapshot, validateAccountantCompany, type AccountantCompany } from '@/lib/accountant-config';
import { getAccountantCompanySessions, listAccountantConversationCandidates } from '@/lib/accountant-company-sessions';
import { isAccountantEntitled } from '@/lib/messengers/accountant-entitlement';
import { defaultAccountantAccountId, getWhatsAppAccount, listWhatsAppAccounts } from '@/lib/messengers/whatsapp-accounts';
import { MessengerToolError, type MessengerToolArguments } from './contract';
import { approve, internal, type MessengerAuthority } from './host';
import { accountantAccountIdOf } from './messaging';

/**
 * Accountant tools. Everything goes through the routes the Accountant panel
 * calls (`/api/accountant/*`), scoped by `accountId` (omitted = the account used for Accountant).
 * Companies can be addressed by WhatsApp group id, company name or slug, and a
 * group by its observed name, so the agent never needs to guess an `@g.us` id.
 */
const api = (pathname: string, accountId: string) => `${pathname}?accountId=${encodeURIComponent(accountId)}`;
const cardLine = (accountId: string) => `WhatsApp account: ${getWhatsAppAccount(accountId).label}`;

/** The Accountant works only with the WhatsApp auto-reply add-on and an active App Store subscription. */
export async function requireAccountant(): Promise<void> {
  if (!(await isAccountantEntitled())) {
    throw new MessengerToolError('accountant_unavailable',
      'The Accountant is not available: it needs the WhatsApp auto-reply add-on installed from the App Store and an active App Store subscription. Tell the user; nothing changed.', 409);
  }
}

export async function accountantStatus(authority: MessengerAuthority, args: MessengerToolArguments) {
  if (!(await isAccountantEntitled())) {
    return {
      available: false,
      nextStep: 'The Accountant is NOT available: it needs the WhatsApp auto-reply add-on installed from the App Store and an active App Store subscription. Tell the user; do not configure anything.',
    };
  }
  const accountId = accountantAccountIdOf(args);
  const account = getWhatsAppAccount(accountId);
  const value = await internal(authority, api('/api/accountant', accountId));
  const { companies, groups, errors, configExists, googleSheets, googleDrive, googleReports, companySessions, companyPreviousSessions } = value;
  return {
    available: true,
    account: { id: account.id, label: account.label, linkedNumber: account.linkedNumber, usedForAccountant: account.accountant },
    availableAccounts: listWhatsAppAccounts().map((item) => ({ id: item.id, label: item.label, linkedNumber: item.linkedNumber, usedForAccountant: item.accountant })),
    configExists, errors, companies,
    observedGroups: (groups as any[]).map((group) => ({ groupId: group.groupId, name: group.name, memberCount: group.members?.length ?? 0, configured: group.configured, companySlug: group.companySlug })),
    googleSheets, googleDrive, googleReports, companySessions, companyPreviousSessions,
    nextStep: !account.accountant
      ? 'This WhatsApp account is not used for Accountant, so it answers no company group. Ask the user to turn "Use for Accountant" on for it in the Accountant window or WhatsApp settings, or use an account with usedForAccountant.'
      : !companies.length
      ? 'No company is configured. Start WhatsApp, let it observe the group, then use accountant_company_set with the group name (or accountant_company_save with the observed groupId ending in @g.us).'
      : 'Accountant is configured. Change one company with accountant_company_set; read or switch its agent conversation with accountant_company_conversation_*.',
  };
}

const same = (left: string, right: string) => left.trim().toLowerCase() === right.trim().toLowerCase();

function pickOne<T>(matches: T[], label: (item: T) => string, ref: string, what: string): T | null {
  if (matches.length > 1) {
    throw new MessengerToolError('ambiguous_group', `"${ref}" matches ${matches.length} ${what}: ${matches.map(label).join('; ')}. Use the exact group id. Nothing changed.`, 409);
  }
  return matches[0] ?? null;
}

function findCompany(accountId: string, ref: string): AccountantCompany | null {
  const { companies } = getAccountantConfigSnapshot(accountId);
  const byId = companies.find((company) => company.groupId === ref);
  if (byId) return byId;
  return pickOne(companies.filter((company) => same(company.slug, ref) || same(company.companyName, ref)),
    (company) => `${company.companyName} (${company.groupId})`, ref, 'companies');
}

function companyOrThrow(accountId: string, ref: unknown): AccountantCompany {
  const company = findCompany(accountId, String(ref));
  if (!company) throw new MessengerToolError('company_not_found', `No company matches "${String(ref)}" on this account. List them with accountant_status. Nothing changed.`, 404);
  return company;
}

function slugify(name: string, taken: Set<string>): string {
  const base = name.normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/đ/gi, 'd').toLowerCase()
    .replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '') || 'company';
  let slug = base;
  for (let n = 2; taken.has(slug); n += 1) slug = `${base}-${n}`;
  return slug;
}

const FIELDS = ['companyName', 'language', 'employeePhones', 'reminderCron', 'reminderPrompt', 'respondToMentions', 'autoCorrectOldRecords', 'reportTemplateUrl', 'accountCodesUrl', 'provider', 'currency'] as const;
const show = (value: unknown) => (Array.isArray(value) ? (value.length ? value.join(', ') : '(none)') : value === '' || value === undefined ? '(empty)' : String(value));

export interface CompanyPlan {
  group: string;
  existing: AccountantCompany | null;
  merged: Record<string, unknown>;
  originalGroupId?: string;
  changes: string[];
}

/**
 * Works out what a patch would do to one company without writing anything.
 * `takenSlugs` and `usedGroups` carry what earlier items of the same batch
 * claim, so two new companies cannot collide.
 */
function planCompany(accountId: string, args: MessengerToolArguments, takenSlugs?: Set<string>, usedGroups?: Set<string>): CompanyPlan {
  const ref = String(args.group);
  const snapshot = getAccountantConfigSnapshot(accountId);
  const existing = findCompany(accountId, ref);
  const patch = Object.fromEntries(FIELDS.filter((field) => args[field] !== undefined).map((field) => [field, args[field]]));

  let merged: Record<string, unknown>;
  let originalGroupId: string | undefined;
  if (existing) {
    merged = { ...existing, ...patch };
    originalGroupId = existing.groupId;
  } else {
    const observed = pickOne(
      snapshot.groups.filter((group) => group.groupId === ref || same(group.name, ref)),
      (group) => `${group.name} (${group.groupId})`, ref, 'observed WhatsApp groups');
    if (!observed) {
      throw new MessengerToolError('group_not_found', `No observed WhatsApp group is named "${ref}" on this account. Start WhatsApp and use whatsapp_refresh_groups, then check accountant_status.observedGroups. Nothing changed.`, 404);
    }
    if (observed.configured) throw new MessengerToolError('already_configured', 'That group is already configured; use its company name.', 409);
    if (patch.language === undefined) {
      throw new MessengerToolError('language_required', 'A new company needs its reply language (for example "vi" or "en"): ask the user. Nothing changed.', 400);
    }
    const companyName = String(patch.companyName ?? observed.name);
    const taken = takenSlugs ?? new Set(snapshot.companies.map((company) => company.slug));
    merged = { groupId: observed.groupId, slug: slugify(companyName, taken), ...patch, companyName };
  }
  // The save applies the same rules; checking here keeps a dry run honest.
  try { validateAccountantCompany(merged); }
  catch (error) { throw new MessengerToolError('invalid_company', `${error instanceof Error ? error.message : String(error)} Ask the user for the missing value. Nothing changed.`, 400); }
  const groupId = String(merged.groupId);
  if (usedGroups?.has(groupId)) throw new MessengerToolError('duplicate_group', `${groupId} appears twice in this request.`, 400);
  usedGroups?.add(groupId);
  takenSlugs?.add(String(merged.slug));

  const changes = existing
    ? FIELDS.filter((field) => field in patch && show((existing as any)[field]) !== show(patch[field]))
      .map((field) => `${field}: ${show((existing as any)[field])} → ${show(patch[field])}`)
    : Object.keys(merged).map((field) => `${field}: ${show(merged[field])}`);
  return { group: ref, existing, merged, ...(originalGroupId ? { originalGroupId } : {}), changes };
}

const saveBody = (accountId: string, plan: CompanyPlan) =>
  ({ action: 'save_company', accountId, company: plan.merged, ...(plan.originalGroupId ? { originalGroupId: plan.originalGroupId } : {}) });

/**
 * Creates or updates one company from only the fields given. The group is its
 * id or name; an existing company keeps everything else (its slug and
 * workspace never change here). One card shows exactly what changes.
 */
export async function accountantCompanySet(authority: MessengerAuthority, args: MessengerToolArguments) {
  await requireAccountant();
  const accountId = accountantAccountIdOf(args);
  const plan = planCompany(accountId, args);
  if (plan.existing && !plan.changes.length) {
    return { accountId, changed: false, company: plan.existing, nextStep: 'Already the way you asked: nothing changed.' };
  }
  await approve(authority, plan.existing ? 'Change Accountant company?' : 'Add Accountant company?', 'cortex.accountant_company_set',
    'The Accountant answers this WhatsApp group and sends its reminders on the schedule below. A change applies from the next message.',
    `${cardLine(accountId)}\nCompany: ${String(plan.merged.companyName)} (${String(plan.merged.groupId)})\n${plan.existing ? 'Changes' : 'New company'}:\n${plan.changes.join('\n')}`);
  const result = await internal(authority, '/api/accountant/agent', { method: 'POST', body: saveBody(accountId, plan) }, 40_000);
  return { accountId, changed: true, created: !plan.existing, company: (result.companies as AccountantCompany[]).find((company) => company.groupId === plan.merged.groupId), reportTemplateError: result.reportTemplateError ?? null, googleSheets: result.googleSheets };
}

const MAX_BATCH = 10;
/** The MCP call is cut off at 55 s and the card can use most of 48 s: start no new save after this. */
const APPLY_BUDGET_MS = 45_000;

/**
 * Sets up several companies (and optionally the Google Sheet) in one go: the
 * whole plan is computed first and nothing is written if any item is invalid;
 * `dryRun` returns the plan without a card; otherwise ONE approval card lists
 * every change and the saves follow. Saves are idempotent patches, so an item
 * skipped for time is finished by repeating the call.
 */
export async function accountantSetupApply(authority: MessengerAuthority, args: MessengerToolArguments) {
  await requireAccountant();
  const startedAt = Date.now();
  const accountId = accountantAccountIdOf(args);
  const items = (args.companies ?? []) as MessengerToolArguments[];
  if (!items.length && !args.googleSheets) throw new MessengerToolError('invalid_arguments', 'Give companies and/or googleSheets.');
  if (items.length > MAX_BATCH) throw new MessengerToolError('too_many_companies', `At most ${MAX_BATCH} companies per call; split the request. Nothing changed.`, 400);

  const snapshot = getAccountantConfigSnapshot(accountId);
  const takenSlugs = new Set(snapshot.companies.map((company) => company.slug));
  const usedGroups = new Set<string>();
  const plans: CompanyPlan[] = [];
  const errors: Array<{ index: number; group: string; code: string; message: string }> = [];
  items.forEach((item, index) => {
    try { plans.push(planCompany(accountId, item, takenSlugs, usedGroups)); }
    catch (error) {
      if (!(error instanceof MessengerToolError)) throw error;
      errors.push({ index, group: String(item.group), code: error.code, message: error.message });
    }
  });
  const summary = plans.map((plan) => ({
    group: plan.group, groupId: plan.merged.groupId, companyName: plan.merged.companyName,
    action: plan.existing ? (plan.changes.length ? 'update' : 'unchanged') : 'create', changes: plan.changes,
  }));
  const sheets = args.googleSheets as { spreadsheetUrl: string; sheetName: string } | undefined;
  if (errors.length) {
    return { accountId, applied: false, errors, plan: summary, nextStep: 'Nothing was changed. Fix or drop the items with errors (ask the user where information is missing, e.g. a language) and call again.' };
  }
  const work = plans.filter((plan) => !plan.existing || plan.changes.length);
  if (args.dryRun === true) {
    return { accountId, dryRun: true, plan: summary, ...(sheets ? { googleSheets: sheets } : {}), nextStep: 'Nothing was written. Show the user this plan, then call again without dryRun to apply it with one approval card.' };
  }
  if (!work.length && !sheets) return { accountId, applied: false, plan: summary, nextStep: 'Already the way you asked: nothing to change.' };

  await approve(authority, 'Apply this Accountant setup?', 'cortex.accountant_setup_apply',
    'The Accountant answers these WhatsApp groups and sends reminders on the schedules below. All of it is applied after this one approval.',
    [cardLine(accountId),
      ...work.map((plan) => `${plan.existing ? 'Change' : 'Add'} ${String(plan.merged.companyName)} (${String(plan.merged.groupId)})\n  ${plan.changes.join('\n  ')}`),
      sheets ? `Google Sheet: ${sheets.spreadsheetUrl} (tab ${sheets.sheetName})` : ''].filter(Boolean).join('\n'));

  const results: Array<Record<string, unknown>> = [];
  for (const plan of work) {
    const label = String(plan.merged.companyName);
    if (Date.now() - startedAt > APPLY_BUDGET_MS) { results.push({ company: label, ok: false, skipped: true, error: 'Out of time for this call; repeat it to finish.' }); continue; }
    try {
      const saved = await internal(authority, '/api/accountant/agent', { method: 'POST', body: saveBody(accountId, plan) }, 40_000);
      results.push({ company: label, ok: true, created: !plan.existing, reportTemplateError: saved.reportTemplateError ?? null });
    } catch (error) { results.push({ company: label, ok: false, error: error instanceof Error ? error.message : String(error) }); }
  }
  let sheetsResult: Record<string, unknown> | undefined;
  if (sheets) {
    try { sheetsResult = { ok: true, status: (await internal(authority, api('/api/accountant/google-sheets', accountId), { method: 'PUT', body: { ...sheets, accountId } }, 40_000)) }; }
    catch (error) { sheetsResult = { ok: false, error: error instanceof Error ? error.message : String(error) }; }
  }
  const failed = results.filter((result) => !result.ok).length + (sheetsResult && sheetsResult.ok === false ? 1 : 0);
  return {
    accountId, applied: true, results, ...(sheetsResult ? { googleSheets: sheetsResult } : {}),
    nextStep: failed ? 'Some items failed or were skipped; report exactly which, with the reason, and repeat the call for the rest only if the user agrees.' : 'Applied. Read accountant_status to confirm and tell the user what changed.',
  };
}

export async function accountantCompanySave(authority: MessengerAuthority, args: MessengerToolArguments) {
  await requireAccountant();
  const accountId = accountantAccountIdOf(args);
  const company = args.company as Record<string, unknown>;
  await approve(authority, 'Save Accountant company?', 'cortex.accountant_company_save',
    'The Accountant answers this WhatsApp group and sends its reminders on the schedule below.',
    `${cardLine(accountId)}\nCompany: ${String(company.companyName)}\nGroup: ${String(company.groupId)}\nReminder cron: ${String(company.reminderCron ?? '')}`);
  return internal(authority, '/api/accountant/agent', { method: 'POST', body: { action: 'save_company', accountId, company, originalGroupId: args.originalGroupId } }, 40_000);
}

export async function accountantCompanyDelete(authority: MessengerAuthority, args: MessengerToolArguments) {
  await requireAccountant();
  const accountId = accountantAccountIdOf(args);
  await approve(authority, 'Delete Accountant company?', 'cortex.accountant_company_delete',
    'The company configuration is removed; WhatsApp history and receipts stay on disk.', `${cardLine(accountId)}\nGroup: ${String(args.groupId)}`);
  return internal(authority, '/api/accountant/agent', { method: 'POST', body: { action: 'delete_company', accountId, groupId: args.groupId, confirm: true } }, 40_000);
}

export async function accountantSheetsConnect(authority: MessengerAuthority, args: MessengerToolArguments) {
  await requireAccountant();
  const accountId = accountantAccountIdOf(args);
  await approve(authority, 'Connect Google Sheets?', 'cortex.accountant_google_sheets_connect',
    'Accountant will write company configuration rows to this spreadsheet through your Cortex Google Account.',
    `${cardLine(accountId)}\nSpreadsheet: ${String(args.spreadsheetUrl)}\nSheet: ${String(args.sheetName)}`);
  return internal(authority, api('/api/accountant/google-sheets', accountId), { method: 'PUT', body: { ...args, accountId } }, 40_000);
}

export async function accountantSheetsDisconnect(authority: MessengerAuthority, args: MessengerToolArguments) {
  await requireAccountant();
  return internal(authority, api('/api/accountant/google-sheets', accountantAccountIdOf(args)), { method: 'DELETE' });
}

export async function accountantSync(authority: MessengerAuthority, args: MessengerToolArguments) {
  await requireAccountant();
  const accountId = accountantAccountIdOf(args);
  await approve(authority, `Sync Accountant ${String(args.target)}?`, `cortex.accountant_sync ${String(args.target)}`,
    args.target === 'receipts' ? 'Recorded receipts are uploaded to Google Drive.' : 'Company configuration is written to the connected spreadsheet.',
    `${cardLine(accountId)}\nTarget: ${String(args.target)}`);
  return internal(authority, '/api/accountant/agent', { method: 'POST', body: { action: args.target === 'receipts' ? 'sync_receipts' : 'sync_config', accountId } }, 45_000);
}

export async function accountantSkillSet(authority: MessengerAuthority, args: MessengerToolArguments) {
  await requireAccountant();
  await approve(authority, 'Change the Accountant instructions?', 'cortex.accountant_skill_set',
    'This rewrites the instructions the Accountant follows when it handles receipts.',
    `New size: ${Buffer.byteLength(String(args.content), 'utf8')} bytes\n${String(args.content).slice(0, 1200)}`);
  return internal(authority, '/api/accountant/skill', { method: 'PUT', body: { content: args.content } });
}

const currentSession = (accountId: string, company: AccountantCompany) => getAccountantCompanySessions([company], accountId)[company.slug] ?? null;

export async function accountantConversationList(authority: MessengerAuthority, args: MessengerToolArguments) {
  await requireAccountant();
  const accountId = accountantAccountIdOf(args);
  const company = companyOrThrow(accountId, args.company);
  const active = currentSession(accountId, company);
  const previous = getAccountantCompanySessions([company], accountId, true)[company.slug] ?? null;
  const conversations = listAccountantConversationCandidates({ accountId, company });
  return {
    accountId, company: { groupId: company.groupId, companyName: company.companyName, provider: company.provider || null },
    activeSessionId: active?.sessionId ?? null, previousSessionId: previous?.sessionId ?? null, conversations,
    nextStep: conversations.length
      ? 'Switch with accountant_company_conversation_select (the provider cannot change here); accountant_company_conversation_new starts fresh at the next message.'
      : 'No stored conversation in this company\'s workspace yet; one opens with the next accounting message.',
  };
}

export async function accountantConversationNew(authority: MessengerAuthority, args: MessengerToolArguments) {
  await requireAccountant();
  const accountId = accountantAccountIdOf(args);
  const company = companyOrThrow(accountId, args.company);
  const active = currentSession(accountId, company);
  if (!active) return { accountId, changed: false, nextStep: 'This company has no active conversation, so the next message already opens a fresh one.' };
  await approve(authority, 'Start a new Accountant conversation?', 'cortex.accountant_company_conversation_new',
    'The next accounting message or reminder opens a fresh agent conversation; the current one stays as the previous conversation. Receipts and the ledger stay in place.',
    `${cardLine(accountId)}\nCompany: ${company.companyName}`);
  await internal(authority, '/api/accountant', { method: 'PATCH', body: { action: 'new_conversation', accountId, groupId: company.groupId, sessionId: active.sessionId } });
  return { accountId, changed: true, previousSessionId: active.sessionId };
}

export async function accountantConversationSelect(authority: MessengerAuthority, args: MessengerToolArguments) {
  await requireAccountant();
  const accountId = accountantAccountIdOf(args);
  const company = companyOrThrow(accountId, args.company);
  // The fence is read before the approval wait, so a change made meanwhile is caught.
  const expected = args.expectedSessionId !== undefined ? String(args.expectedSessionId) : currentSession(accountId, company)?.sessionId ?? null;
  await approve(authority, 'Switch the Accountant conversation?', 'cortex.accountant_company_conversation_select',
    'The next accounting message continues the chosen conversation; the current one becomes the previous conversation.',
    `${cardLine(accountId)}\nCompany: ${company.companyName}\nProvider: ${String(args.provider)}\nSession: ${String(args.sessionId)}`);
  await internal(authority, '/api/accountant', {
    method: 'PATCH',
    body: { action: 'select_conversation', accountId, groupId: company.groupId, provider: args.provider, sessionId: args.sessionId, expectedSessionId: expected },
  });
  return { accountId, changed: true, activeSessionId: args.sessionId };
}
