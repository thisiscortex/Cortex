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
import {
  getGoogleDriveReceiptStatus,
  syncAllRecordedReceiptsToGoogleDrive,
} from '@/lib/accountant-google-drive';
import { configureCompanyReportTemplate, getCompanyReportStatuses } from '@/lib/accountant-google-reports';
import { accountantAccountIdFromRequest } from '@/lib/accountant-scope';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(req: Request) {
  return NextResponse.json(await accountantSnapshot(accountantAccountIdFromRequest(req)));
}

export async function POST(req: Request) {
  const body = await req.json().catch(() => ({}));
  const action = typeof body.action === 'string' ? body.action.trim() : '';

  try {
    const accountId = accountantAccountIdFromRequest(req, body);
    if (action === 'get_snapshot') return NextResponse.json(await accountantSnapshot(accountId));

    if (action === 'save_company') {
      if (!body.company || typeof body.company !== 'object') {
        return NextResponse.json({ error: 'save_company requires a company object.' }, { status: 400 });
      }
      const snapshot = upsertAccountantCompany(
        body.company as Record<string, unknown>,
        body.originalGroupId,
        accountId,
      );
      const companyInput = body.company as Record<string, unknown>;
      const groupId = typeof companyInput.groupId === 'string' ? companyInput.groupId.trim() : '';
      const company = snapshot.companies.find((item) => item.groupId === groupId);
      let reportTemplateError: string | null = null;
      if (company?.reportTemplateUrl) {
        try {
          await configureCompanyReportTemplate(company, accountId);
        } catch (error) {
          reportTemplateError = error instanceof Error ? error.message : String(error);
        }
      }
      const googleSheets = await syncAccountantConfigToGoogleSheets(snapshot.companies, accountId);
      return NextResponse.json({
        ...(await accountantSnapshot(accountId)),
        googleSheets,
        reportTemplateError,
      });
    }

    if (action === 'delete_company') {
      if (body.confirm !== true) {
        return NextResponse.json({ error: 'delete_company requires confirm=true after an explicit user deletion request.' }, { status: 400 });
      }
      if (typeof body.groupId !== 'string' || !body.groupId.trim()) {
        return NextResponse.json({ error: 'delete_company requires groupId.' }, { status: 400 });
      }
      const snapshot = deleteAccountantCompany(body.groupId, accountId);
      const googleSheets = await syncAccountantConfigToGoogleSheets(snapshot.companies, accountId);
      return NextResponse.json({ ...(await accountantSnapshot(accountId)), googleSheets });
    }

    if (action === 'sync_config') {
      const snapshot = getAccountantConfigSnapshot(accountId);
      return NextResponse.json({ ...(await accountantSnapshot(accountId)), googleSheets: await syncAccountantConfigToGoogleSheets(snapshot.companies, accountId) });
    }

    if (action === 'sync_receipts') {
      const snapshot = getAccountantConfigSnapshot(accountId);
      const results = await syncAllRecordedReceiptsToGoogleDrive(snapshot.companies, accountId);
      return NextResponse.json({
        ...(await accountantSnapshot(accountId)),
        results,
        failed: results.filter((result) => !result.ok).length,
      });
    }

    return NextResponse.json({
      error: 'Unknown accountant action.',
      availableActions: ['get_snapshot', 'save_company', 'delete_company', 'sync_config', 'sync_receipts'],
    }, { status: 400 });
  } catch (error) {
    return NextResponse.json({ error: error instanceof Error ? error.message : String(error) }, { status: 400 });
  }
}

async function accountantSnapshot(accountId: string) {
  const connector = await getGoogleDriveConnectorState();
  const [googleSheets, googleDrive] = await Promise.all([
    getGoogleSheetsSyncStatus(connector, accountId),
    getGoogleDriveReceiptStatus(connector, accountId),
  ]);
  return {
    ...getAccountantConfigSnapshot(accountId),
    googleSheets,
    googleDrive,
    googleReports: getCompanyReportStatuses(accountId),
    availableActions: ['get_snapshot', 'save_company', 'delete_company', 'sync_config', 'sync_receipts'],
  };
}
