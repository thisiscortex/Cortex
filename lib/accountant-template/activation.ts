import { getAccountantConfigSnapshot, type AccountantCompany } from '../accountant-config';
import { openAccountantGoogle } from '../accountant-google-api';
import { chartSheet } from './chart-sheet';
import type { ReportProgress } from './progress';
import { withReportState } from './queue';
import { activate, load, location } from './store';

// Drive operations precede the report lock, matching the receipt writer.
export async function activateCompanyTemplate(
  account: string,
  company: AccountantCompany,
  version: string,
  start: number,
  report?: ReportProgress,
  initialOnly = false,
) {
  const companies = () => getAccountantConfigSnapshot(account).companies;
  const dir = location(account, company.slug);
  function check() {
    const current = companies().find((c) => c.groupId === company.groupId);
    if (
      current?.slug !== company.slug ||
      current.reportTemplateUrl !== company.reportTemplateUrl ||
      current.accountCodesUrl !== company.accountCodesUrl
    )
      throw Error('Company settings changed.');
    const state = load(dir);
    const selected = state.versions[version];
    if (
      !selected?.skill?.tests ||
      !selected.skill.program ||
      selected.source !== company.reportTemplateUrl ||
      (selected.accounts?.url || '') !== company.accountCodesUrl ||
      state.groupId !== company.groupId ||
      state.book.pending ||
      !Number.isSafeInteger(start) ||
      start < 1 ||
      start > 999999999
    )
      throw Error('Check settings and pending work before activation.');
    if (initialOnly && (state.active || state.draft !== version)) {
      if (state.active === version) return;
      throw Error('Template changed during setup.');
    }
    return state;
  }
  const state = check();
  if (!state) return;
  const chart = state.versions[version].skill.chart;
  let directory: string | undefined;
  if (chart) {
    report?.({ stage: 'directory' });
    const { withDriveState, ensureAccountantCompanyFolder } = await import('../accountant-google-drive');
    directory = await withDriveState(account, async () => {
      const latest = check();
      if (!latest) return;
      const google = await openAccountantGoogle();
      const folder = await ensureAccountantCompanyFolder(google, account, company);
      return chartSheet(
        google,
        account,
        company,
        folder,
        chart,
        version,
        companies,
        latest.directories?.[version],
      );
    });
  }
  await withReportState(account, async () => {
    if (check()) activate(account, company, version, start, directory);
  });
}

export async function activateInitialDraft(account: string, company: AccountantCompany, report?: ReportProgress) {
  const state = load(location(account, company.slug));
  if (state.active || !state.draft) return;
  await activateCompanyTemplate(account, company, state.draft, state.start, report, true);
}
