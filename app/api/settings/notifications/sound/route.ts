import { NextResponse } from 'next/server';
import { importNotificationSound, NotificationSettingsError } from '@/lib/notification-settings';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/** Imports an audio file from a local path as the custom notification sound. */
export async function POST(req: Request) {
  // A web page can send a text/plain POST without a CORS preflight; JSON cannot.
  if ((req.headers.get('content-type') || '').split(';')[0].trim().toLowerCase() !== 'application/json') {
    return NextResponse.json({ error: 'Send the request as application/json.' }, { status: 415 });
  }
  const body = await req.json().catch(() => null) as { path?: unknown; name?: unknown } | null;
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    return NextResponse.json({ error: 'The request must be a JSON object.' }, { status: 400 });
  }
  try {
    return NextResponse.json({ preferences: await importNotificationSound({ path: body.path, name: body.name }) });
  } catch (error) {
    if (error instanceof NotificationSettingsError) return NextResponse.json({ error: error.message }, { status: error.status });
    return NextResponse.json({ error: 'The sound could not be imported.' }, { status: 500 });
  }
}
