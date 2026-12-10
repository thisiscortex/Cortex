import { NextResponse } from 'next/server';
import { NotificationSettingsError, previewNotification } from '@/lib/notification-settings';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/** Shows a sample alert (and plays the sound) with the current settings. */
export async function POST(req: Request) {
  // A web page can send a text/plain POST without a CORS preflight; JSON cannot.
  if ((req.headers.get('content-type') || '').split(';')[0].trim().toLowerCase() !== 'application/json') {
    return NextResponse.json({ error: 'Send the request as application/json.' }, { status: 415 });
  }
  const body = await req.json().catch(() => ({})) as { title?: unknown; body?: unknown };
  try {
    return NextResponse.json(await previewNotification({ title: body?.title, body: body?.body }));
  } catch (error) {
    if (error instanceof NotificationSettingsError) return NextResponse.json({ error: error.message }, { status: error.status });
    return NextResponse.json({ error: 'The preview could not be shown.' }, { status: 500 });
  }
}
