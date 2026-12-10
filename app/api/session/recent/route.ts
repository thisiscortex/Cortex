import { NextResponse } from 'next/server';
import { getEngine, ENGINE_KINDS } from '@/lib/engines';
import type { EngineKind } from '@/lib/engines/types';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export interface RecentSessionEntry {
  provider: EngineKind;
  slug: string;
  sessionId: string;
  title: string;
  mtime: number;
}

const DEFAULT_LIMIT = 20;
const MAX_LIMIT = 100;

/**
 * Cross-provider "most recently touched session" list, used to open the chat
 * HUD (plans/cortex-chat-hud) against a real session when Cmd/Ctrl+Shift+H is
 * pressed but no local CLI session is focused in the main window. Unlike
 * `/api/projects`, which is scoped to a single provider, this fans out across
 * every `EngineKind` and merges by `mtime` — a provider that isn't configured
 * on this machine is skipped rather than failing the whole request.
 */
export async function GET(req: Request) {
  const url = new URL(req.url);
  const limitParam = Number(url.searchParams.get('limit'));
  const limit = Number.isFinite(limitParam) && limitParam > 0 ? Math.min(Math.floor(limitParam), MAX_LIMIT) : DEFAULT_LIMIT;

  const entries: RecentSessionEntry[] = [];
  for (const provider of ENGINE_KINDS) {
    try {
      const engine = getEngine(provider);
      for (const project of engine.listProjects()) {
        for (const session of project.sessions) {
          entries.push({
            provider,
            slug: project.slug,
            sessionId: session.sessionId,
            title: session.title || project.label,
            mtime: session.mtime,
          });
        }
      }
    } catch {
      // Provider unavailable/unconfigured on this machine — skip, don't fail the whole list.
    }
  }

  entries.sort((a, b) => b.mtime - a.mtime);
  return NextResponse.json(entries.slice(0, limit));
}
