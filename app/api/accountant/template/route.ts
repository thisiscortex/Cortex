import { withTemplateProgress, type ReportProgress } from '@/lib/accountant-template/progress';
import { activateCompanyTemplate } from '@/lib/accountant-template/activation';
import { NextResponse } from 'next/server';
import { accountantAccountIdFromRequest } from '@/lib/accountant-scope';
import { getAccountantConfigSnapshot, optionalSpreadsheetUrl } from '@/lib/accountant-config';
import { readAccountSheet } from '@/lib/accountant-template/account-sheet';
import { analyze, draft, load, location, upload, vendorRule } from '@/lib/accountant-template/store';
import { csv, receiptLayout } from '@/lib/accountant-template/output';
import { withReportState } from '@/lib/accountant-template/queue';
import { isWhatsAppAgentProvider } from '@/lib/messengers/providers';

export const runtime = 'nodejs';
export async function POST(req: Request) {
  return withTemplateProgress(req, (report) => runWithProgress(req, report));
}

async function runWithProgress(req: Request, report: ReportProgress) {
  try {
    const body = await req.json();
    const account = accountantAccountIdFromRequest(req, body);
    const company = getAccountantConfigSnapshot(account).companies.find((c) => c.groupId === body.groupId);
    const slug = company?.slug || String(body.slug || '');
    if (body.action === 'upload') {
      if (typeof body.bytes !== 'string' || body.bytes.length > 2800000) throw Error('Choose a file under 2 MB.');
      return NextResponse.json({
        url: await upload(account, slug, String(body.name), Buffer.from(body.bytes, 'base64')),
      });
    }
    const source = optionalSpreadsheetUrl(body.url);
    const dir = location(account, slug);
    const codes = optionalSpreadsheetUrl(body.accountCodesUrl);
    const saved = company && company.reportTemplateUrl === source && company.accountCodesUrl === codes;
    if (!source) throw Error('Choose a template.');
    const provider = isWhatsAppAgentProvider(body.provider) ? body.provider : company?.provider;
    const regenerate = body.action === 'relearn';
    const review = body.action === 'analyze' || regenerate;
    if (!review && body.action !== 'activate' && body.action !== 'vendor') throw Error('Unknown template action.');
    const preview = review
      ? saved && company
        ? await draft(account, company, true, regenerate, report)
        : await analyze(
            dir,
            source,
            provider,
            regenerate,
            report,
            codes ? { url: codes, accounts: await readAccountSheet(codes) } : undefined,
          )
      : undefined;
    if (body.action === 'activate') {
      if (!company || !saved) throw Error('Save this company and template first.');
      await activateCompanyTemplate(account, company, body.version, body.start, report);
    }
    if (review) report({ stage: 'preview' });
    return await withReportState(account, async () => {
      if (body.action === 'vendor') {
        if (!company || !saved) throw Error('Save the template first.');
        vendorRule(account, company, body.version, body.pattern, body.vendor, body.remove === true);
      }
      const state = load(dir);
      const skill = preview ?? state.versions[state.active || '']?.skill;
      if (!skill?.tests) throw Error('Analyze this template before activating it.');
      const { book } = state;
      if (state.groupId && state.groupId !== company?.groupId) throw Error('Choose a unique company name.');
      const rules = state.vendorRules?.filter((r) => r.version === skill.version) || [];
      const corrections = book.entries
        .filter(
          (e) =>
            e.version === skill.version &&
            e.vendor &&
            book.history.some((h) => h.file === e.file && h.pattern !== e.pattern),
        )
        .map(({ vendor, pattern }) => ({ vendor, pattern }));
      const layout = receiptLayout(skill);
      const examples = skill.patterns.map(({ kind, count, examples, lines, input }) => ({
        kind,
        count,
        examples,
        lines,
        input,
        csv: csv(
          [
            layout.header,
            ...lines.map((row) => layout.linked(row, 'https://drive.google.com/file/d/EXAMPLE/view')),
          ],
          skill,
        ),
      }));
      return NextResponse.json({
        chart: skill.chart,
        directory: state.directories?.[skill.version],
        tests: skill.tests,
        instructions: skill.program.instructions,
        questions: skill.program.questions,
        rules,
        corrections,
        header: skill.header,
        roles: skill.roles,
        evidence: skill.evidence,
        examples,
        records: skill.records,
        documents: skill.documents,
        sizes: skill.sizes,
        version: skill.version,
        saved: !!saved,
        active: state.active,
        start: state.start,
        versions: Object.keys(state.versions).filter(
          (k) => state.versions[k].source === source && state.versions[k].skill.tests,
        ),
        id: book.id,
        csvId: book.csvId,
        pending: !!book.pending,
        posted: book.entries.length,
      });
    });
  } catch (e) {
    return NextResponse.json(
      { error: e instanceof Error ? e.message : 'Template analysis failed.' },
      { status: 400 },
    );
  }
}
