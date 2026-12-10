import fs from 'node:fs';
import path from 'node:path';
import { NextResponse } from 'next/server';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

function readMiniAppCliSdkDocs(): string | null {
  const candidates = [
    // Packaged Cortex starts the Next standalone server with this directory as cwd.
    path.join(process.cwd(), 'miniapp-cli-sdk', 'docs.html'),
    // Source/dev Cortex runs from the repository root with the pinned SDK tag installed.
    path.join(process.cwd(), 'node_modules', '@cortex', 'miniapp-cli-sdk', 'docs.html'),
  ];
  for (const candidate of candidates) {
    try {
      if (fs.statSync(candidate).isFile()) return fs.readFileSync(candidate, 'utf8');
    } catch {
      // Try the next reviewed app-owned location.
    }
  }
  return null;
}

export async function GET() {
  const html = readMiniAppCliSdkDocs();
  if (html === null) {
    return NextResponse.json({ error: 'Mini App CLI SDK documentation is unavailable.' }, { status: 404 });
  }

  return new NextResponse(html, {
    status: 200,
    headers: {
      'Content-Type': 'text/html; charset=utf-8',
      'Content-Security-Policy': [
        "default-src 'none'",
        "style-src 'unsafe-inline'",
        "script-src 'unsafe-inline'",
        'img-src data:',
        "frame-ancestors 'self'",
        "form-action 'none'",
        "base-uri 'none'",
      ].join('; '),
      'X-Content-Type-Options': 'nosniff',
      'Cache-Control': 'private, no-store',
    },
  });
}
