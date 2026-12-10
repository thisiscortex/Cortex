import { NextResponse } from 'next/server';
import { exactObject, isUserInterfaceRequest, jsonBody, withBuilder } from '@/lib/builder/guard';
import { miniAppReleaseState, retryMiniAppWindows, startMiniAppRelease, stopMiniAppRelease } from '@/lib/builder/miniapps/release';
import { requireBuilderPass } from '@/lib/builder/builder-pass';
import { isBumpKind } from '@/lib/builder/core';
import { isMacArch } from '@/lib/builder/target-types';
import type { MiniAppReleaseOptions } from '@/lib/builder/miniapps/sync';
import { listMiniAppRepos, miniAppCandidate, miniAppLocalState, preflightMiniApp, selectMiniAppRepo, syncMiniApp } from '@/lib/builder/miniapps/sync';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 600;

export async function GET(req: Request) {
  return withBuilder(async () => {
    const key = new URL(req.url).searchParams.get('key');
    return { ...miniAppReleaseState(key), ...await miniAppLocalState(key) };
  });
}

// Every action here creates a repository, pushes code, builds or publishes to
// the user's GitHub, so only a click in the Mini app studio may call it: never
// an agent through the Builder MCP, and never another page on this port.
export async function POST(req: Request) {
  if (!isUserInterfaceRequest(req)) {
    return NextResponse.json({ error: 'Releasing a mini app needs the Builder studio', code: 'MINI_APP_REQUIRES_STUDIO' }, { status: 403 });
  }
  return withBuilder(async () => {
    const body = exactObject<{ action?: string; key?: unknown; buildWindows?: unknown; kind?: unknown; signed?: unknown; macArch?: unknown; fullName?: unknown; overwriteRemote?: unknown; storePackage?: unknown }>(await jsonBody(req), ['action', 'key', 'buildWindows', 'kind', 'signed', 'macArch', 'fullName', 'overwriteRemote', 'storePackage']);
    const kind = body.kind === undefined ? 'patch' : body.kind;
    if (!isBumpKind(kind)) throw new Error('Invalid version bump');
    const macArch = body.macArch === undefined ? 'both' : body.macArch;
    if (!isMacArch(macArch)) throw new Error('Invalid macOS architecture');
    const options: MiniAppReleaseOptions = { buildWindows: Boolean(body.buildWindows), kind, signed: body.signed === true, macArch, storePackage: body.storePackage === true };
    switch (body.action) {
      case 'repos':
        return listMiniAppRepos();
      case 'select-repo':
        return selectMiniAppRepo(body.key, body.fullName ?? null);
      case 'sync':
        return syncMiniApp(body.key, { overwriteRemote: body.overwriteRemote === true });
      case 'preflight': {
        const { context: _context, ...result } = await preflightMiniApp(body.key, options);
        return result;
      }
      case 'candidate':
        return { candidate: await miniAppCandidate(body.key, kind) };
      case 'publish':
        await requireBuilderPass();
        return { job: await startMiniAppRelease(body.key, options) };
      case 'retry-windows':
        await requireBuilderPass();
        return { job: retryMiniAppWindows(body.key) };
      case 'stop':
        return stopMiniAppRelease(body.key);
      default:
        throw new Error('Unknown mini app release action');
    }
  });
}
