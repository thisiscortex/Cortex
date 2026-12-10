import { NextResponse } from 'next/server';
import { effectiveStatus, recallMemory, retention } from '@/lib/memory';
import { loadVisibleRecords } from '@/lib/memory/store';
import { lexicalScore, tokenize } from '@/lib/memory/score';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const MAX_RESULTS = 25;

/**
 * Deeper lookup than the block auto-injected into a turn — this is what the
 * `memory_search` tool calls when the model needs more than the top few
 * beliefs, or wants the history behind one (`superseded=1`).
 */
export async function GET(req: Request) {
  try {
    const params = new URL(req.url).searchParams;
    const query = params.get('q') || '';
    const projectSlug = params.get('project') || undefined;
    const includeSuperseded = params.get('superseded') === '1';
    const limit = Math.min(MAX_RESULTS, Math.max(1, Number(params.get('limit')) || 10));

    if (!includeSuperseded) {
      const result = recallMemory({ projectSlug, query, limit });
      return NextResponse.json({ query, records: decorate(result.records) });
    }

    // The superseded path deliberately bypasses recall's recallable filter:
    // the whole point is to see what a belief replaced.
    const queryTokens = new Set(tokenize(query));
    const records = loadVisibleRecords(projectSlug)
      .map((record) => ({ record, score: queryTokens.size ? lexicalScore(queryTokens, record) : 1 }))
      .filter((entry) => entry.score > 0)
      .sort((a, b) => b.score - a.score)
      .slice(0, limit)
      .map((entry) => entry.record);

    return NextResponse.json({ query, records: decorate(records) });
  } catch (e: any) {
    return NextResponse.json({ error: e?.message || 'Memory search failed' }, { status: 500 });
  }
}

function decorate(records: ReturnType<typeof loadVisibleRecords>) {
  const now = Date.now();
  return records.map((record) => ({
    id: record.id,
    scope: record.scope,
    subject: record.subject,
    kind: record.kind,
    claim: record.claim,
    why: record.why,
    status: effectiveStatus(record, { now }),
    supersededBy: record.supersededBy,
    retention: Number(retention(record, { now }).toFixed(3)),
    updatedAt: record.updatedAt,
  }));
}
