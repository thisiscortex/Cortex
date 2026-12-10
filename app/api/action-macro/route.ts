import { NextResponse } from 'next/server';
import {
  actionMacroStatus,
  deleteActionMacro,
  readActionMacro,
  renameActionMacro,
  startActionMacro,
  stopActionMacro,
} from '@/lib/action-macro';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const DEV_ELECTRON_ACTION_MACRO_URL = 'http://127.0.0.1:3231/api/action-macro';

// Desktop action-macro recorder control for the UI's "Action macro" button.
// GET returns the recorder status; POST {action: 'start'|'stop'|'get'|'rename'|'delete', name?, newName?}
// controls or inspects the detached recorder. Recordings land in the shared
// recordings dir, replayable by computer-control sessions via replay_recording.
function actionMacroBridgeUrl(): { url: string; required: boolean } | null {
  if (process.env.ELECTRON_ACTION_MACRO_URL) {
    return { url: process.env.ELECTRON_ACTION_MACRO_URL, required: true };
  }
  if (process.env.NODE_ENV !== 'production') {
    return { url: DEV_ELECTRON_ACTION_MACRO_URL, required: false };
  }
  return null;
}

export async function GET() {
  const bridge = actionMacroBridgeUrl();
  if (bridge) {
    try {
      const res = await fetch(bridge.url);
      const payload = await res.json().catch(() => ({}));
      return NextResponse.json(payload, { status: res.status });
    } catch (e: any) {
      if (bridge.required) {
        return NextResponse.json({ error: e?.message || 'action-macro bridge unavailable' }, { status: 502 });
      }
    }
  }
  return NextResponse.json(actionMacroStatus());
}

export async function POST(req: Request) {
  let body: { action?: string; name?: string; newName?: string } = {};
  try {
    body = await req.json();
  } catch {}
  const bridge = actionMacroBridgeUrl();
  if (bridge) {
    try {
      const res = await fetch(bridge.url, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(body),
      });
      const payload = await res.json().catch(() => ({}));
      return NextResponse.json(payload, { status: res.status });
    } catch (e: any) {
      if (bridge.required) {
        return NextResponse.json({ error: e?.message || 'action-macro bridge unavailable' }, { status: 502 });
      }
    }
  }
  try {
    if (body.action === 'start') return NextResponse.json(await startActionMacro(body.name));
    if (body.action === 'stop') return NextResponse.json(await stopActionMacro());
    if (body.action === 'get') return NextResponse.json(readActionMacro(body.name || ''));
    if (body.action === 'rename') return NextResponse.json(renameActionMacro(body.name || '', body.newName || ''));
    if (body.action === 'delete') return NextResponse.json(deleteActionMacro(body.name || ''));
    return NextResponse.json({ error: 'action must be "start", "stop", "get", "rename", or "delete"' }, { status: 400 });
  } catch (e: any) {
    const status = actionMacroStatus();
    return NextResponse.json({
      error: e?.message || 'action-macro request failed',
      permissions: status.permissions,
      permissionPrompt: status.permissionPrompt,
      warning: status.warning,
    }, { status: 500 });
  }
}
