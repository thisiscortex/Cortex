import fs from 'fs';
import { NextResponse } from 'next/server';
import { readAuditJsonl, resolveAuditPath, readCoworkTitle } from '@/lib/cowork';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(
  _req: Request,
  { params }: { params: Promise<{ accountId: string; projectId: string; sessionId: string }> },
) {
  const { accountId, projectId, sessionId } = await params;

  const auditPath = resolveAuditPath(accountId, projectId, sessionId);
  if (!auditPath || !fs.existsSync(auditPath)) {
    return NextResponse.json({ error: 'Not found' }, { status: 404 });
  }

  try {
    const title = readCoworkTitle(accountId, projectId, sessionId);
    const messages = readAuditJsonl(auditPath);
    return NextResponse.json({ title, messages });
  } catch (e: any) {
    return NextResponse.json({ error: e.message }, { status: 500 });
  }
}
