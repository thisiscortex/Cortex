import { NextResponse } from 'next/server';
import { exactObject, isUserInterfaceRequest, jsonBody, withBuilder } from '@/lib/builder/guard';
import { cancelWindowsRust, startWindowsRust, windowsRustStatus } from '@/lib/installed-apps/local-runtime/windows-rust';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET() {
  return withBuilder(async () => ({ toolchain: windowsRustStatus() }));
}
export async function POST(req: Request) {
  if (!isUserInterfaceRequest(req)) return NextResponse.json({ error: 'Rust setup requires the Builder studio.', code: 'RUST_SETUP_REQUIRES_STUDIO' }, { status: 403 });
  return withBuilder(async () => {
    const body = exactObject<{ action?: unknown }>(await jsonBody(req), ['action']);
    if (body.action === 'install') return { toolchain: startWindowsRust() };
    if (body.action === 'cancel') return { toolchain: cancelWindowsRust() };
    throw new Error('Invalid Rust setup action.');
  });
}
