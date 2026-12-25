import { NextResponse } from 'next/server';
import { getCompanyReportStatuses } from '@/lib/accountant-google-reports';
import { getAccountantConfigSnapshot } from '@/lib/accountant-config';
import {
  getGoogleDriveReceiptStatus,
  syncAllRecordedReceiptsToGoogleDrive,
  syncRecordedReceiptToGoogleDrive,
} from '@/lib/accountant-google-drive';
import { accountantAccountIdFromRequest } from '@/lib/accountant-scope';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(req: Request) {
  const accountId = accountantAccountIdFromRequest(req);
  return NextResponse.json(await getGoogleDriveReceiptStatus(undefined, accountId));
}

export async function POST(req: Request) {
  let body: Record<string, unknown> = {};
  try {
    if (req.body) body = await req.json();
  } catch {
    return NextResponse.json({ error: 'Invalid JSON body.' }, { status: 400 });
  }

  try {
    const accountId = accountantAccountIdFromRequest(req, body);
    const companies = getAccountantConfigSnapshot(accountId).companies;
    const companySlug = typeof body.companySlug === 'string' ? body.companySlug.trim() : '';
    const receiptFile = typeof body.receiptFile === 'string' ? body.receiptFile.trim() : '';
    if (companySlug || receiptFile) {
      if (!companySlug || !receiptFile) {
        return NextResponse.json({ error: 'companySlug and receiptFile are both required.' }, { status: 400 });
      }
      const result = await syncRecordedReceiptToGoogleDrive(companies, { companySlug, receiptFile }, accountId);
      const ok = result.ok && (!result.report || result.report.ok);
      return NextResponse.json({ result, googleDrive: await getGoogleDriveReceiptStatus(undefined, accountId) }, { status: ok ? 200 : 502 });
    }

    const results = await syncAllRecordedReceiptsToGoogleDrive(companies, accountId);
    const failed = results.filter((result) => !result.ok);
    return NextResponse.json({
      results,
      googleReports: getCompanyReportStatuses(accountId),
      error: failed[0]?.error ?? null,
      synced: results.filter((result) => result.ok && (!result.cached || result.report?.appended)).length,
      alreadySynced: results.filter((result) => result.ok && result.cached && !result.report?.appended).length,
      failed: failed.length,
      googleDrive: await getGoogleDriveReceiptStatus(undefined, accountId),
    }, { status: failed.length ? 502 : 200 });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return NextResponse.json({ error: message }, { status: 400 });
  }
}
