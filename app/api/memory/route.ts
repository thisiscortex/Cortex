import { NextResponse } from 'next/server';
import { listMemory, readConflicts, writeMemory } from '@/lib/memory';
import { MEMORY_KINDS, type MemoryKind } from '@/lib/memory/types';
import { loadSettings } from '@/lib/settings';
import { normalizeEngineKind } from '@/lib/engines';
import { hasChatLockPolicies } from '@/lib/chat-lock/filter';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/** Every belief visible to a project, plus the conflict history behind them. */
export async function GET(req: Request) {
  try {
    const params = new URL(req.url).searchParams;
    const projectSlug = params.get('project') || undefined;
    return NextResponse.json({
      enabled: loadSettings().memory.enabled,
      projectSlug: projectSlug || null,
      records: listMemory(projectSlug),
      conflicts: hasChatLockPolicies() ? [] : readConflicts(50),
    });
  } catch (e: any) {
    return NextResponse.json({ error: e?.message || 'Could not read memory' }, { status: 500 });
  }
}

/**
 * Write one belief explicitly. Used by the `memory_write` tool and by the UI's
 * "remember this". Goes through the same reconciliation as extracted beliefs,
 * so an explicit write still supersedes-and-flags rather than overwrites.
 */
export async function POST(req: Request) {
  try {
    const body = await req.json().catch(() => ({}));
    const claim = typeof body.claim === 'string' ? body.claim.trim() : '';
    const subject = typeof body.subject === 'string' ? body.subject.trim() : '';
    const kind = normalizeKind(body.kind);
    if (!claim || !subject || !kind) {
      return NextResponse.json(
        { error: `claim, subject and kind are required; kind must be one of: ${MEMORY_KINDS.join(', ')}` },
        { status: 400 },
      );
    }

    const projectSlug = typeof body.projectSlug === 'string' && body.projectSlug ? body.projectSlug : undefined;
    const scope = body.scope === 'global' || !projectSlug ? 'global' : 'project';

    const result = await writeMemory(
      {
        scope,
        subject,
        kind,
        claim,
        why: typeof body.why === 'string' ? body.why.trim() || undefined : undefined,
        // An explicit write is a statement of intent, so it starts fully
        // confident and important; only extracted beliefs are hedged.
        importance: unit(body.importance, 0.8),
        confidence: unit(body.confidence, 1),
        volatility: unit(body.volatility, kind === 'fact' || kind === 'reference' ? 0.4 : 0),
      },
      {
        providerKind: normalizeEngineKind(body.providerKind) || loadSettings().defaultProvider,
        slug: projectSlug || '',
        sessionId: typeof body.sessionId === 'string' ? body.sessionId : 'manual',
        timestamp: Date.now(),
      },
      projectSlug,
    );

    return NextResponse.json({ ok: true, ...result });
  } catch (e: any) {
    return NextResponse.json({ error: e?.message || 'Could not write memory' }, { status: 500 });
  }
}

function normalizeKind(value: unknown): MemoryKind | null {
  if (typeof value !== 'string') return null;
  const clean = value.trim().toLowerCase();
  return (MEMORY_KINDS as readonly string[]).includes(clean) ? (clean as MemoryKind) : null;
}

function unit(value: unknown, fallback: number): number {
  const parsed = typeof value === 'number' ? value : Number(value);
  if (!Number.isFinite(parsed)) return fallback;
  return Math.min(1, Math.max(0, parsed));
}
