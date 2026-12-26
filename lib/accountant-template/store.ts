import type { ReportProgress } from './progress';
import { mergeChart, type Decision } from './chart';
import { research } from './research';
import { applyAccountSheet, readAccountSheet, type AccountList } from './account-sheet';
import { withReportState } from './queue';
import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { accountantScope } from '../accountant-scope';
import type { AccountantCompany } from '../accountant-config';
import { ledgerFiles } from '../accountant-receipt-inventory';
import { digest, type Skill, type Posting, type Invoice, type Value } from './skill';
import { learn, readSheet, readUpload } from './source';

export type Entry = {
  receiptUrl?: string;
  decisions?: Decision[];
  vendor?: string;
  file: string;
  hash: string;
  business: string;
  invoice: string;
  serial: number;
  pattern: number;
  lines: Value[][];
  version: string;
};
export type Book = {
  id?: string;
  tab?: number;
  folder?: string;
  csvId?: string;
  creating?: string;
  entries: Entry[];
  pending?: Entry;
  history: Entry[];
  sheetHash?: string;
  csvHash?: string;
};
type State = {
  directories?: Record<string, string>;
  vendorRules?: { vendor: string; version: string; pattern: number }[];
  groupId?: string;
  active?: string;
  draft?: string;
  versions: Record<string, { source: string; skill: Skill; accounts?: { url: string; digest: string } }>;
  start: number;
  book: Book;
  baseline: string[];
};
export function location(account: string, slug: string) {
  if (!/^[a-z0-9-]+$/.test(slug)) throw Error('Invalid company.');
  return path.join(accountantScope(account).runDir, 'config', 'templates', slug);
}
export function save(file: string, data: unknown) {
  fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
  const tmp = file + '.' + randomUUID();
  fs.writeFileSync(tmp, JSON.stringify(data), { mode: 0o600, flag: 'wx' });
  fs.renameSync(tmp, file);
}
export function load(dir: string): State {
  const file = path.join(dir, 'state.json');
  if (!fs.existsSync(file)) return { versions: {}, start: 1, baseline: [], book: { entries: [], history: [] } };
  return JSON.parse(fs.readFileSync(file, 'utf8'));
}
export function persist(dir: string, state: State) {
  save(path.join(dir, 'state.json'), state);
}
export async function upload(account: string, slug: string, name: string, bytes: Buffer) {
  const layout = await readUpload(bytes, name);
  const id = digest(layout);
  save(path.join(location(account, slug), id + '.json'), layout);
  return 'local:' + id;
}
export async function analyze(
  dir: string,
  source: string,
  provider?: AccountantCompany['provider'],
  force = false,
  report?: ReportProgress,
  sheet?: { url: string; accounts: AccountList },
) {
  report?.({ stage: 'reading' });
  let layout;
  if (/^local:[a-f0-9]{64}$/.test(source)) {
    const file = path.join(dir, source.slice(6) + '.json');
    if (!fs.existsSync(file)) throw Error('Upload this template for the selected company.');
    layout = JSON.parse(fs.readFileSync(file, 'utf8'));
    if (!Array.isArray(layout.rows)) throw Error('Re-upload the original file to generate a tested skill.');
  } else layout = await readSheet(source);
  const key = digest(['ledger-v1', source, provider || '', layout]);
  // `learned` is the replayed skill alone; `verified` adds the looked-up chart.
  const [learned, verified] = ['learned-', 'verified-'].map((name) => path.join(dir, name + key + '.json'));
  const reuse = (file: string) => {
    if (force || !fs.existsSync(file)) return;
    const cached = JSON.parse(fs.readFileSync(file, 'utf8')) as Skill;
    if (cached.tests && cached.program && cached.sourceHash === digest(layout)) return cached;
  };
  const known = sheet ? undefined : reuse(verified);
  if (known) {
    report?.({ stage: 'cached' });
    return known;
  }
  let skill = reuse(learned) ?? (sheet ? reuse(verified) : undefined);
  if (skill) report?.({ stage: 'cached' });
  else {
    skill = await learn(layout, provider, undefined, report);
    save(learned, skill);
  }
  if (!skill.chart) {
    save(verified, skill);
    return skill;
  }
  let chart;
  if (sheet) chart = applyAccountSheet(skill.chart, sheet.accounts, sheet.url);
  else {
    const { country, language } = skill.chart;
    report?.({ stage: 'researching', country });
    chart = mergeChart(skill.chart, await research(country, language));
  }
  const result: Skill = { ...skill, chart, version: digest([skill.version, chart]) };
  if (!sheet) save(verified, result);
  return result;
}
export async function draft(
  account: string,
  company: AccountantCompany,
  refresh = false,
  regenerate = false,
  report?: ReportProgress,
) {
  const dir = location(account, company.slug);
  const state = load(dir);
  const source = company.reportTemplateUrl;
  if (state.book.id && source.includes('/d/' + state.book.id + '/'))
    throw Error('Choose a template separate from this company report.');
  if (state.groupId && state.groupId !== company.groupId) throw Error('The template belongs to another group.');
  const existing = state.versions[state.draft || state.active || ''];
  const url = company.accountCodesUrl;
  const sheet = url ? { url, accounts: await readAccountSheet(url) } : undefined;
  const accounts = sheet && { url, digest: digest(sheet.accounts) };
  if (
    !refresh &&
    existing?.source === source &&
    existing.skill.tests &&
    existing.accounts?.url === accounts?.url &&
    existing.accounts?.digest === accounts?.digest
  ) {
    report?.({ stage: 'cached' });
    return existing.skill;
  }
  const skill = await analyze(dir, source, company.provider, regenerate, report, sheet);
  // Inference can take minutes. Only serialize the final state transition with report writes.
  return withReportState(account, async () => {
    const next = load(dir);
    if (next.groupId && next.groupId !== company.groupId) throw Error('The template belongs to another group.');
    if (next.book.id && source.includes('/d/' + next.book.id + '/'))
      throw Error('Choose a template separate from this company report.');
    const version = digest([source, skill.version]);
    if (!next.active && !next.draft)
      next.baseline = [...ledgerFiles(path.join(accountantScope(account).companiesDir, company.slug))];
    next.groupId = company.groupId;
    next.versions[version] = { source, skill: { ...skill, version }, accounts };
    next.draft = version;
    persist(dir, next);
    return next.versions[version].skill;
  });
}
export function activate(
  account: string,
  company: AccountantCompany,
  version: string,
  start: number,
  directory?: string,
) {
  const dir = location(account, company.slug);
  const state = load(dir);
  if (state.groupId && state.groupId !== company.groupId)
    throw Error('This company slug is bound to a different group.');
  state.groupId = company.groupId;
  const selected = state.versions[version];
  if (
    !selected?.skill.tests ||
    !selected.skill.program ||
    selected.source !== company.reportTemplateUrl ||
    (selected.accounts?.url || '') !== company.accountCodesUrl ||
    !Number.isSafeInteger(start) ||
    start <= 0 ||
    start > 999999999
  )
    throw Error('Review this template and the first document number.');
  if (state.book.pending) throw Error('Reconcile the pending entry first.');
  const old = state.versions[state.active || ''];
  if (state.book.id && old && digest(old.skill.header) !== digest(selected.skill.header))
    throw Error('Existing report requires a layout migration.');
  if (selected.skill.chart) {
    if (directory) (state.directories ??= {})[version] = directory;
    if (!state.directories?.[version]) throw Error('Verify the company account directory before activation.');
  }
  if (!state.active) state.start = start;
  state.active = version;
  delete state.draft;
  persist(dir, state);
  const vendorRules = state.vendorRules?.filter((r) => r.version === version);
  const { patterns, header, roles, program } = selected.skill;
  save(path.join(dir, 'current.json'), {
    chart: selected.skill.chart,
    directory: state.directories?.[version],
    vendorRules,
    groupId: company.groupId,
    source: selected.source,
    accountCodesUrl: selected.accounts?.url || '',
    version,
    header,
    roles,
    instructions: program.instructions,
    questions: program.questions,
    patterns: patterns.map(({ kind, examples, input }, pattern) => ({
      pattern,
      kind,
      when: examples[0],
      sampleInput: input,
      exampleDecisions: selected.skill.chart
        ? patterns[pattern].lines.map((row) => {
            const c = selected.skill.chart!;
            return [c.account, c.counter, c.side].map((i) => String(row[i] ?? ''));
          })
        : undefined,
    })),
  });
}
export function posting(account: string, slug: string, file: string): Posting {
  const workspace = path.join(accountantScope(account).companiesDir, slug);
  const target = path.join(workspace, path.basename(file) + '.posting.json');
  if (!fs.existsSync(target)) return {};
  const stat = fs.lstatSync(target);
  if (
    !stat.isFile() ||
    stat.size > 32000 ||
    fs.realpathSync(target) !== path.join(fs.realpathSync(workspace), path.basename(target))
  )
    throw Error('Invalid posting record.');
  const post = JSON.parse(fs.readFileSync(target, 'utf8'));
  if (
    !post ||
    typeof post !== 'object' ||
    Array.isArray(post) ||
    typeof post.version !== 'string' ||
    !Number.isInteger(post.pattern) ||
    (post.invoice != null && typeof post.invoice !== 'string') ||
    (post.distinct != null && typeof post.distinct !== 'boolean') ||
    !post.input ||
    typeof post.input !== 'object' ||
    Array.isArray(post.input)
  )
    throw Error('Review posting details.');
  return post;
}
export function fingerprint(receipt: Invoice, post: Posting) {
  return digest([receipt, post]);
}

export function vendorRule(
  account: string,
  company: AccountantCompany,
  version: string,
  pattern: number,
  vendor: string,
  remove: boolean,
) {
  const dir = location(account, company.slug);
  const state = load(dir);
  const selected = state.versions[version];
  if (
    state.book.pending ||
    state.active !== version ||
    selected?.source !== company.reportTemplateUrl ||
    state.groupId !== company.groupId ||
    !Number.isInteger(pattern) ||
    !selected.skill.patterns[pattern] ||
    !vendor ||
    vendor.length > 150
  )
    throw Error('Review the active version and vendor first.');
  const name = vendor.trim().toLowerCase();
  if (!name) throw Error('Enter a vendor.');
  state.vendorRules = (state.vendorRules || []).filter((r) => r.vendor !== name || r.version !== version);
  if (!remove) state.vendorRules.push({ vendor: name, version, pattern });
  persist(dir, state);
  activate(account, company, version, state.start);
}
