import { NextResponse } from 'next/server';
import QRCode from 'qrcode';
import { getTelegramQrCode } from '@/lib/telegram-bot-manager';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET() {
  // The sidecar stores Telegram's `tg://login?token=…` URL; the QR image is
  // rendered here so the token never has to round-trip through the renderer as
  // anything but a picture.
  const raw = getTelegramQrCode();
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
