import { NextResponse } from 'next/server';
import {
  adoptGitTurnCapture,
  checkoutSessionGitBranch,
  createSessionGitBaseline,
  readSessionGitAvailability,
  readSessionGitReview,
  undoSessionGitBaseline,
} from '@/lib/git-review';
import { normalizeEngineKind } from '@/lib/engines';
import { sessionCatalogHomeIdentity } from '@/lib/session-catalog/service';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(
  req: Request,
  { params }: { params: Promise<{ slug: string; sessionId: string }> },
) {
  const { slug, sessionId } = await params;
  const url = new URL(req.url);
  const owner = reviewOwner(url);
  try {
    if (url.searchParams.get('status') === '1') {
      return NextResponse.json(readSessionGitAvailability(slug, sessionId));
    }
    return NextResponse.json(readSessionGitReview(slug, sessionId, {
      baselineId: url.searchParams.get('baselineId') || undefined,
      file: url.searchParams.get('file') || undefined,
      includeDiff: url.searchParams.get('diff') !== '0',
      historyOffset: optionalInteger(url.searchParams.get('historyOffset')),
      historyLimit: optionalInteger(url.searchParams.get('historyLimit')),
      includeHistoryFiles: url.searchParams.get('historyFiles') === '1',
      owner,
    }));
  } catch (e: any) {
    return NextResponse.json({ error: e.message || 'Could not read git changes' }, { status: e.status || 500 });
  }
}

export async function POST(
  req: Request,
  { params }: { params: Promise<{ slug: string; sessionId: string }> },
) {
  const { slug, sessionId } = await params;
  try {
    let baseline = createSessionGitBaseline(slug, sessionId);
    const owner = reviewOwner(new URL(req.url));
    if (owner) baseline = adoptGitTurnCapture(baseline.baselineId, owner);
    return NextResponse.json({
      baselineId: baseline.baselineId,
      createdAt: baseline.createdAt,
      cwd: baseline.cwd,
      repoRoot: baseline.repoRoot,
      branch: baseline.branch,
      head: baseline.head,
      state: baseline.state,
    });
  } catch (e: any) {
    if (e?.message === 'Session working directory is not inside a git repository') {
      return NextResponse.json({ skipped: true, reason: 'not_git' });
    }
    return NextResponse.json({ error: e.message || 'Could not create turn baseline' }, { status: e.status || 500 });
  }
}

function optionalInteger(value: string | null): number | undefined {
  if (value === null || !/^\d+$/.test(value)) return undefined;
  return Number(value);
}

function reviewOwner(url: URL) {
  const provider = normalizeEngineKind(url.searchParams.get('provider'));
  return provider ? { provider, providerHomeKey: sessionCatalogHomeIdentity(provider) } : undefined;
}

export async function DELETE(
  req: Request,
  { params }: { params: Promise<{ slug: string; sessionId: string }> },
) {
  const { slug, sessionId } = await params;
  const url = new URL(req.url);
  const baselineId = url.searchParams.get('baselineId') || '';
  try {
    if (!baselineId) {
      return NextResponse.json({ error: 'Missing baselineId' }, { status: 400 });
    }
    return NextResponse.json(undoSessionGitBaseline(slug, sessionId, baselineId, reviewOwner(url)));
  } catch (e: any) {
    return NextResponse.json({ error: e.message || 'Could not undo turn changes' }, { status: e.status || 500 });
  }
}

export async function PATCH(
  req: Request,
  { params }: { params: Promise<{ slug: string; sessionId: string }> },
) {
  const { slug, sessionId } = await params;
  const body = await req.json().catch(() => ({}));
  try {
    if (body.action !== 'checkout') {
      return NextResponse.json({ error: 'Unsupported git action' }, { status: 400 });
    }
    return NextResponse.json(checkoutSessionGitBranch(slug, sessionId, {
      branch: String(body.branch || ''),
      create: body.create === true,
    }));
  } catch (e: any) {
    return NextResponse.json({ error: e.message || 'Could not update branch' }, { status: e.status || 500 });
  }
}
