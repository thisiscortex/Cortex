import { NextResponse } from 'next/server';
import QRCode from 'qrcode';
import { getQrCode } from '@/lib/bot-manager';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(req: Request) {
  const accountId = new URL(req.url).searchParams.get('accountId') || undefined;
  let raw: string | null;
  try { raw = getQrCode(accountId); } catch { return NextResponse.json({ dataUrl: null }, { status: 404 }); }
  if (!raw) return NextResponse.json({ dataUrl: null });

  try {
    const dataUrl = await QRCode.toDataURL(raw, {
      width: 280,
      margin: 2,
      color: { dark: '#000000', light: '#ffffff' },
    });
    return NextResponse.json({ dataUrl });
  } catch {
    return NextResponse.json({ dataUrl: null });
  }
}
