import { NextResponse } from 'next/server';
import {
  answerRemoteControlPrompt,
  getRemoteControlStatus,
  updateRemoteControlConfig,
} from '@/lib/claude-remote-control/manager';
import type { RemoteControlConfig } from '@/lib/claude-remote-control/types';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET() {
  return NextResponse.json(getRemoteControlStatus());
}

/**
 * Actions:
 *  - `update` with any of `enabled`, `directory`, `spawnMode`, `permissionMode`
 *    (validated in config.ts; invalid values fall back to defaults);
 *  - `answer` with `yes: boolean` for the CLI's open yes/no question.
 */
export async function POST(req: Request) {
  const body = await req.json().catch(() => null) as Record<string, unknown> | null;
  const action = typeof body?.action === 'string' ? body.action : '';

  if (action === 'update') {
    const patch: Partial<RemoteControlConfig> = {};
    if (typeof body?.enabled === 'boolean') patch.enabled = body.enabled;
    if (body && 'directory' in body) {
      if (body.directory !== null && typeof body.directory !== 'string') {
        return NextResponse.json({ error: 'directory must be a string or null' }, { status: 400 });
      }
      patch.directory = body.directory;
    }
    if ('spawnMode' in (body ?? {})) patch.spawnMode = body?.spawnMode as RemoteControlConfig['spawnMode'];
    if ('permissionMode' in (body ?? {})) patch.permissionMode = body?.permissionMode as RemoteControlConfig['permissionMode'];
    return NextResponse.json(updateRemoteControlConfig(patch));
  }

  if (action === 'answer') {
    if (typeof body?.yes !== 'boolean') {
      return NextResponse.json({ error: 'yes must be a boolean' }, { status: 400 });
    }
    if (!answerRemoteControlPrompt(body.yes)) {
      return NextResponse.json({ error: 'No question is waiting for an answer' }, { status: 409 });
    }
    return NextResponse.json(getRemoteControlStatus());
  }

  return NextResponse.json({ error: 'Unknown action' }, { status: 400 });
}
