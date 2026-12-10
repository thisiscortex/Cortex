import { conditionalJsonResponse } from '@/lib/http/conditional-json';
import { NextResponse } from 'next/server';
import type { EngineKind } from '@/lib/engines/types';
import { withSessionDiagnostics, recordSessionDiagnostic, diagnosticErrorCode } from '@/lib/self-debug/server';
import {
  readSessionCatalog,
  readSessionCatalogPage,
  readSessionCatalogProjectHeads,
  readSessionCatalogProjectPage,
  sessionCatalogHomeIdentity,
  refreshSessionCatalog,
  scheduleSessionCatalogRefresh,
  sessionCatalogNeedsRefresh,
  SessionCatalogPageError,
} from '@/lib/session-catalog/service';
import { whatsappAccountForProjectSlug } from '@/lib/messengers/whatsapp-accounts';

const conditionalScopes = new Set<string>();

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

function provider(value: string | null): EngineKind | null {
  return value === 'claude' || value === 'codex' || value === 'meta' || value === 'local'
    || value === 'antigravity' || value === 'grok' || value === 'kimi'
    ? value
    : null;
}

export async function GET(request: Request) {
  return withSessionDiagnostics(request, async () => {
  try {
    const url = new URL(request.url);
    const selected = provider(url.searchParams.get('provider'));
    if (!selected) return NextResponse.json({ error: 'provider is required', code: 'invalid_request' }, { status: 400 });
    const cursor = url.searchParams.get('cursor');
    const view = url.searchParams.get('view');
    const slug = url.searchParams.get('slug');
    const refresh = url.searchParams.get('refresh');
    if (refresh !== null && refresh !== '1') {
      return NextResponse.json({ error: 'refresh must be 1', code: 'invalid_request' }, { status: 400 });
    }
    if (cursor && refresh === '1') {
      return NextResponse.json({ error: 'refresh cannot be combined with a cursor', code: 'invalid_request' }, { status: 400 });
    }
    const limitValue = url.searchParams.get('limit');
    const limit = limitValue === null ? undefined : Number(limitValue);
    if (view !== null && view !== 'projects' && view !== 'project') {
      return NextResponse.json({ error: 'view must be projects or project', code: 'invalid_request' }, { status: 400 });
    }
    if (view === 'projects' && (cursor !== null || slug !== null || limitValue !== null)) {
      return NextResponse.json({ error: 'projects view does not accept cursor, slug, or limit', code: 'invalid_request' }, { status: 400 });
    }
    if (view === 'project' && (!cursor || !slug || limitValue !== null || refresh !== null)) {
      return NextResponse.json({ error: 'project view requires slug and cursor only', code: 'invalid_request' }, { status: 400 });
    }
    const conditional = !cursor && refresh !== '1' && request.headers.has('if-none-match');
    const scope = `${selected}:${sessionCatalogHomeIdentity(selected)}`;
    recordSessionDiagnostic('catalog_read', { cache: readSessionCatalog(selected) ? 'available' : 'missing', hasCursor: !!cursor });
    if (!cursor && (refresh === '1' || !readSessionCatalog(selected))) await refreshSessionCatalog(selected);
    else if (!cursor && conditional && (!conditionalScopes.has(scope) || sessionCatalogNeedsRefresh(selected))) {
      // Validate a durable startup snapshot once, and reconcile dirty sources
      // before a 304 rather than deferring them to the next polling cycle.
      await refreshSessionCatalog(selected);
      conditionalScopes.add(scope);
    } else if (!cursor && sessionCatalogNeedsRefresh(selected)) scheduleSessionCatalogRefresh(selected);
    const value = view === 'projects'
      ? readSessionCatalogProjectHeads({ provider: selected })
      : view === 'project'
        ? readSessionCatalogProjectPage({ provider: selected, slug: slug!, cursor: cursor! })
        : readSessionCatalogPage({ provider: selected, cursor, limit });
    const projected = 'projects' in value
      ? {
        ...value,
        projects: value.projects.map((project) => {
          const account = whatsappAccountForProjectSlug(project.slug);
          return account ? { ...project, messengerAccountLabel: account.label } : project;
        }),
      }
      : value;
    const rows = 'totalRows' in projected
      ? projected.totalRows
      : 'projects' in projected
        ? projected.projects.reduce((total, project) => total + project.indexedSessionCount, 0)
        : projected.indexedSessionCount;
    recordSessionDiagnostic('catalog_ready', { generation: projected.generation, rows, coverageComplete: projected.coverage.complete });
    return refresh === '1'
      ? conditionalJsonResponse(new Request(request.url), projected)
      : conditionalJsonResponse(request, projected);
  } catch (error) {
    if (error instanceof SessionCatalogPageError) {
      diagnosticErrorCode(error.code);
      return NextResponse.json({ error: error.message, code: error.code }, { status: error.status });
    }
    diagnosticErrorCode('catalog_unavailable');
    return NextResponse.json({ error: error instanceof Error ? error.message : 'Could not load session catalog', code: 'catalog_unavailable' }, { status: 503 });
  }
  });
}
