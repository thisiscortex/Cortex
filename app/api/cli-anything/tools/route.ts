import { NextResponse } from 'next/server';
import { listInstalledCliAnythingTools } from '@/lib/cli-anything/lifecycle';
import { isTrustedCliAnythingRequest } from '@/lib/cli-anything/request-security';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(request: Request) {
  if (!isTrustedCliAnythingRequest(request)) {
    return NextResponse.json({ error: 'CLI-Anything tools must be requested by Cortex.' }, { status: 403 });
  }
  return NextResponse.json({ tools: listInstalledCliAnythingTools() }, {
    headers: { 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' },
  });
}
