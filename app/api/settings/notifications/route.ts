import { NextResponse } from 'next/server';
import { NotificationSettingsError, readNotificationSettings, updateNotificationSettings } from '@/lib/notification-settings';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

// A web page can send a text/plain POST without a CORS preflight; JSON cannot.
function isJson(req: Request): boolean {
  return (req.headers.get('content-type') || '').split(';')[0].trim().toLowerCase() === 'application/json';
}

function failure(error: unknown) {
  if (error instanceof NotificationSettingsError) return NextResponse.json({ error: error.message }, { status: error.status });
  return NextResponse.json({ error: 'Notification settings are unavailable.' }, { status: 500 });
}

/** The user's notification settings: popup placement, sound, alert duration, kinds. */
export async function GET() {
  try {
    return NextResponse.json({ preferences: await readNotificationSettings() });
  } catch (error) {
    return failure(error);
  }
}

/** Changes only the settings named in the body; used by the chat/voice tools. */
export async function PATCH(req: Request) {
  if (!isJson(req)) return NextResponse.json({ error: 'Send the change as application/json.' }, { status: 415 });
  const patch = await req.json().catch(() => null);
  if (!patch || typeof patch !== 'object' || Array.isArray(patch)) {
    return NextResponse.json({ error: 'The change must be a JSON object.' }, { status: 400 });
  }
  try {
    return NextResponse.json({ preferences: await updateNotificationSettings(patch) });
  } catch (error) {
    return failure(error);
  }
}
