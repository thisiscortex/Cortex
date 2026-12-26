import { chartSheet } from './chart-sheet';
import { readSheet } from './source';
import { assertSeparate } from './guard';
import { openAccountantGoogle } from '../accountant-google-api';
import { getAccountantConfigSnapshot, type AccountantCompany } from '../accountant-config';
import { load, location, persist, posting, fingerprint } from './store';
import { digest, render, type Invoice } from './skill';
import { csv, deliver } from './output';

// Build once per inventory scan. Re-reading the entire journal and ledger for
// each receipt makes a background status refresh quadratic in company size.
export function receiptIndex(account: string, company: AccountantCompany) {
  const state = load(location(account, company.slug));
  const baseline = new Set(state.baseline);
  const entries = new Map(state.book.entries.map((e) => [e.file, e]));
  return (receipt: Invoice) => {
    if (state.groupId !== company.groupId) return false;
    if (baseline.has(receipt.receiptFile)) return true;
    const entry = entries.get(receipt.receiptFile);
    return (
      !!entry &&
      !!entry.receiptUrl &&
      entry.receiptUrl === receipt.receiptUrl &&
      entry.hash === fingerprint(receipt, posting(account, company.slug, entry.file))
    );
  };
}

export async function publish(
  account: string,
  company: AccountantCompany,
  receipt: Invoice,
  folder?: string,
  previous?: { spreadsheetId: string; rows: Record<string, { receiptUrl: string }> },
) {
  const dir = location(account, company.slug);
  const state = load(dir);
  const selected = state.versions[state.active || ''];
  if (
    state.groupId !== company.groupId ||
    !selected ||
    selected.source !== company.reportTemplateUrl ||
    (selected.accounts?.url || '') !== company.accountCodesUrl
  )
    throw Error('Review and activate the template in Accountant Settings.');
  if (!folder) throw Error('Missing company folder.');
  const { book } = state;
  const file = receipt.receiptFile;
  const old = book.entries.find((e) => e.file === file);
  const post = posting(account, company.slug, file);
  const hash = fingerprint(receipt, post);
  if (state.baseline.includes(file) || (old?.hash === hash && old.receiptUrl === receipt.receiptUrl))
    return { id: book.id, appended: false };
  const skill = selected.skill;
  if (book.pending && (book.pending.file !== file || book.pending.hash !== hash))
    throw Error('Reconcile the pending posting first.');
  if (!book.pending && old?.hash === hash) book.pending = { ...old };
  if (!book.pending) {
    if (post.version !== skill.version) throw Error('Review this invoice against the active template.');
    const serial = old?.serial ?? state.start + book.entries.length;
    const lines = await render(skill, receipt, post, serial);
    csv([skill.header, ...lines], skill);
    const vendor = receipt.vendor.trim().toLowerCase();
    const rule = state.vendorRules?.find((r) => r.vendor === vendor && r.version === skill.version);
    if (rule && rule.pattern !== post.pattern)
      throw Error('Review the posting pattern against the approved vendor rule.');
    const invoice = String(post.invoice || '')
      .trim()
      .toLowerCase();
    const business = digest([
      receipt.vendor.toLowerCase().trim(),
      receipt.billDate,
      receipt.currency,
      Number(receipt.amount),
      invoice,
    ]);
    if (book.entries.some((e) => e.file !== file && e.business === business) && (!post.distinct || invoice))
      throw Error('Possible duplicate invoice. Review the supplier and invoice number.');
    if (!selected.source.startsWith('local:') && digest(await readSheet(selected.source)) !== skill.sourceHash)
      throw Error('The template has changed. Review and activate a new version.');
    const current = getAccountantConfigSnapshot(account).companies.find((c) => c.slug === company.slug);
    if (current?.reportTemplateUrl !== selected.source || current.groupId !== company.groupId)
      throw Error('Company settings changed.');
    book.pending = {
      decisions: post.decisions,
      file,
      hash,
      business,
      invoice,
      vendor,
      serial,
      pattern: post.pattern ?? 0,
      lines,
      version: skill.version,
    };
  }
  book.pending.receiptUrl = receipt.receiptUrl;
  if (previous && previous.spreadsheetId === book.id) {
    for (const entry of book.entries) {
      if (entry.file !== file) entry.receiptUrl ??= previous.rows[entry.file]?.receiptUrl;
    }
  }
  const google = await openAccountantGoogle();
  const check = () => {
    const companies = getAccountantConfigSnapshot(account).companies;
    if (book.id) assertSeparate(book.id, companies);
    const current = companies.find((c) => c.slug === company.slug);
    if (current?.reportTemplateUrl !== selected.source || current.groupId !== company.groupId)
      throw Error('Company settings changed.');
  };
  check();
  if (skill.chart) {
    const id = state.directories?.[skill.version];
    if (!id) throw Error('Review account directory first.');
    await chartSheet(
      google,
      account,
      company,
      folder,
      skill.chart,
      skill.version,
      () => getAccountantConfigSnapshot(account).companies,
      id,
    );
    check();
  }
  persist(dir, state);
  const id = await deliver(
    google,
    account,
    company.slug,
    company.companyName,
    folder,
    book,
    skill,
    state.versions,
    () => {
      check();
      persist(dir, state);
    },
  );
  return { id, appended: old?.hash !== hash };
}
