import { NextResponse } from 'next/server';
import { getAccountantConfigSnapshot } from '@/lib/accountant-config';
import {
  disconnectGoogleSheets,
  getGoogleSheetsSyncStatus,
  saveGoogleSheetsConnection,
  syncAccountantConfigToGoogleSheets,
} from '@/lib/accountant-google-sheets';
import { accountantAccountIdFromRequest } from '@/lib/accountant-scope';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(req: Request) {
  const accountId = accountantAccountIdFromRequest(req);
  return NextResponse.json(await getGoogleSheetsSyncStatus(undefined, accountId));
}

export async function PUT(req: Request) {
  let body: Record<string, unknown>;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: 'Invalid JSON body.' }, { status: 400 });
  }

  try {
    const accountId = accountantAccountIdFromRequest(req, body);
    saveGoogleSheetsConnection(body, accountId);
    const companies = getAccountantConfigSnapshot(accountId).companies;
    return NextResponse.json(await syncAccountantConfigToGoogleSheets(companies, accountId));
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return NextResponse.json({ error: message }, { status: 400 });
  }
}

export async function POST(req: Request) {
  try {
    const accountId = accountantAccountIdFromRequest(req);
    const status = await getGoogleSheetsSyncStatus(undefined, accountId);
    if (!status.configured) {
      return NextResponse.json({ error: 'Google Sheets sync is not configured.' }, { status: 400 });
    }
    const companies = getAccountantConfigSnapshot(accountId).companies;
    return NextResponse.json(await syncAccountantConfigToGoogleSheets(companies, accountId));
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return NextResponse.json({ error: message }, { status: 400 });
  }
}

export async function DELETE(req: Request) {
  try {
    const accountId = accountantAccountIdFromRequest(req);
    disconnectGoogleSheets(accountId);
    return NextResponse.json(await getGoogleSheetsSyncStatus(undefined, accountId));
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
