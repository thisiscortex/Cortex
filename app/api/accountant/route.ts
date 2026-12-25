import { withTemplateProgress, type ReportProgress } from '@/lib/accountant-template/progress';
import { NextResponse } from 'next/server';
import {
  deleteAccountantCompany,
  getAccountantConfigSnapshot,
  upsertAccountantCompany,
} from '@/lib/accountant-config';
import {
  getGoogleDriveConnectorState,
  getGoogleSheetsSyncStatus,
  syncAccountantConfigToGoogleSheets,
} from '@/lib/accountant-google-sheets';
import { getGoogleDriveReceiptStatus } from '@/lib/accountant-google-drive';
import { configureCompanyReportTemplate, getCompanyReportStatuses } from '@/lib/accountant-google-reports';
import { accountantAccountIdFromRequest } from '@/lib/accountant-scope';
import {
  getAccountantCompanySessions,
  listAccountantConversationCandidates,
  resetAccountantCompanySession,
  selectAccountantCompanySession,
} from '@/lib/accountant-company-sessions';
import { canResetAccountantConversation, isWhatsAppContactBusy } from '@/lib/bot-manager';
import { whatsappSessionKey } from '@/lib/messengers/whatsapp-accounts';
import { isWhatsAppAgentProvider } from '@/lib/messengers/providers';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(req: Request) {
  const accountId = accountantAccountIdFromRequest(req);
  const url = new URL(req.url);
  if (url.searchParams.get('view') === 'conversations') {
    const groupId = url.searchParams.get('groupId');
    if (!groupId) return NextResponse.json({ error: 'invalid_request' }, { status: 400 });
    const company = getAccountantConfigSnapshot(accountId).companies.find((item) => item.groupId === groupId);
    if (!company) return NextResponse.json({ error: 'company_not_found' }, { status: 404 });
    return NextResponse.json({ conversations: listAccountantConversationCandidates({ accountId, company }) });
  }
  const connector = await getGoogleDriveConnectorState();
  const [googleSheets, googleDrive] = await Promise.all([
    getGoogleSheetsSyncStatus(connector, accountId),
    getGoogleDriveReceiptStatus(connector, accountId),
  ]);
  const snapshot = getAccountantConfigSnapshot(accountId);
  return NextResponse.json({
    ...snapshot,
    companySessions: getAccountantCompanySessions(snapshot.companies, accountId),
    companyPreviousSessions: getAccountantCompanySessions(snapshot.companies, accountId, true),
    googleSheets,
    googleDrive,
    googleReports: getCompanyReportStatuses(accountId),
  });
}

export async function PATCH(req: Request) {
  const origin = req.headers.get('origin');
  if (origin) {
    try {
      const requestUrl = new URL(req.url);
      const requestOrigin = new URL(origin);
      // Next can normalize the loopback URL to localhost. The Host header
      // preserves the address the browser used (for example 127.0.0.1).
      if (requestOrigin.protocol !== requestUrl.protocol
        || requestOrigin.host !== (req.headers.get('host') ?? requestUrl.host)) {
        return NextResponse.json({ error: 'forbidden' }, { status: 403 });
      }
    } catch {
      return NextResponse.json({ error: 'forbidden' }, { status: 403 });
    }
  }
  let body: Record<string, unknown>;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: 'invalid_request' }, { status: 400 });
  }
  const action = body?.action;
  const selecting = action === 'select_conversation';
  const expectedSessionId = selecting ? body.expectedSessionId : body.sessionId;
  if (!body || (action !== 'new_conversation' && !selecting) || typeof body.accountId !== 'string' || !body.accountId
    || typeof body.groupId !== 'string' || (expectedSessionId !== null && typeof expectedSessionId !== 'string')
    || (typeof expectedSessionId === 'string' && (!expectedSessionId || expectedSessionId.length > 256))
    || (!selecting && (typeof body.sessionId !== 'string' || !body.sessionId))
    || (selecting && (!isWhatsAppAgentProvider(body.provider) || typeof body.sessionId !== 'string'
      || !body.sessionId || body.sessionId.length > 256))) {
    return NextResponse.json({ error: 'invalid_request' }, { status: 400 });
  }
  if (selecting && Object.keys(body).some((key) => !['action', 'accountId', 'groupId', 'provider', 'sessionId', 'expectedSessionId'].includes(key))) {
    return NextResponse.json({ error: 'invalid_request' }, { status: 400 });
  }
  try {
    const accountId = accountantAccountIdFromRequest(req, body);
    const company = getAccountantConfigSnapshot(accountId).companies.find((item) => item.groupId === body.groupId);
    if (!company) return NextResponse.json({ error: 'company_not_found' }, { status: 404 });
    if (!canResetAccountantConversation(accountId)) {
      return NextResponse.json({ error: 'worker_restart_required' }, { status: 409 });
    }
    if (isWhatsAppContactBusy(accountId, whatsappSessionKey(accountId, company.groupId))) {
      return NextResponse.json({ error: 'company_busy' }, { status: 409 });
    }
    if (selecting) {
      const result = selectAccountantCompanySession({
        accountId,
        company,
        provider: body.provider as Parameters<typeof selectAccountantCompanySession>[0]['provider'],
        sessionId: body.sessionId as string,
        expectedSessionId: expectedSessionId as string | null,
      });
      if (result === 'selected') return NextResponse.json({ ok: true });
      if (result === 'session_changed') return NextResponse.json({ error: result }, { status: 409 });
      return NextResponse.json({ error: result }, { status: 400 });
    }
    const changed = resetAccountantCompanySession({ accountId, company, expectedSessionId: expectedSessionId as string });
    return changed ? NextResponse.json({ ok: true }) : NextResponse.json({ error: 'session_changed' }, { status: 409 });
  } catch {
    return NextResponse.json({ error: 'session_unavailable' }, { status: 400 });
  }
}

export async function PUT(req: Request) {
  return withTemplateProgress(req, report => runWithProgress(req, report));
}

async function runWithProgress(req: Request, report: ReportProgress) {
  let body: Record<string, unknown>;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: 'Invalid JSON body.' }, { status: 400 });
  }

  try {
    const accountId = accountantAccountIdFromRequest(req, body);
    const snapshot = upsertAccountantCompany(
      body.company && typeof body.company === 'object'
        ? body.company as Record<string, unknown>
        : {},
      body.originalGroupId,
      accountId,
    );
    const companyInput = body.company && typeof body.company === 'object'
      ? body.company as Record<string, unknown>
      : {};
    const groupId = typeof companyInput.groupId === 'string' ? companyInput.groupId.trim() : '';
    const company = snapshot.companies.find((item) => item.groupId === groupId);
    let reportTemplateError: string | null = null;
    if (company?.reportTemplateUrl) {
      try {
        await configureCompanyReportTemplate(company, accountId, report);
      } catch (error) {
        reportTemplateError = error instanceof Error ? error.message : String(error);
      }
    }
    report({stage:'sync'});
    const googleSheets = await syncAccountantConfigToGoogleSheets(snapshot.companies, accountId);
    return NextResponse.json({
      ...snapshot,
      googleSheets,
      googleDrive: await getGoogleDriveReceiptStatus(undefined, accountId),
      googleReports: getCompanyReportStatuses(accountId),
      reportTemplateError,
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return NextResponse.json({ error: message }, { status: 400 });
  }
}

export async function DELETE(req: Request) {
  let body: Record<string, unknown>;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: 'Invalid JSON body.' }, { status: 400 });
  }

  try {
    const accountId = accountantAccountIdFromRequest(req, body);
    const snapshot = deleteAccountantCompany(body.groupId, accountId);
    const googleSheets = await syncAccountantConfigToGoogleSheets(snapshot.companies, accountId);
    return NextResponse.json({
      ...snapshot,
      googleSheets,
      googleDrive: await getGoogleDriveReceiptStatus(undefined, accountId),
      googleReports: getCompanyReportStatuses(accountId),
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return NextResponse.json({ error: message }, { status: 400 });
  }
}
