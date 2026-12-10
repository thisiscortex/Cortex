import path from 'node:path';
import { NextResponse } from 'next/server';
import {
  listProjectFiles,
  ProjectFilesRequestError,
  resolveAllowedProjectCwd,
} from '@/lib/project-files';
import { ENGINE_KINDS, getEngine } from '@/lib/engines';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

function knownProjectDirectories(): string[] {
  const directories = new Set<string>();
  for (const provider of ENGINE_KINDS) {
    try {
      const engine = getEngine(provider);
      for (const project of engine.listProjects()) {
        const directory = engine.getProjectDirectory?.(project.slug);
        if (directory && path.isAbsolute(directory)) directories.add(directory);
      }
    } catch {
      // One unavailable provider must not prevent another provider's known
      // project from authorizing this names-only lookup.
    }
  }
  return [...directories];
}

export async function GET(request: Request) {
  const url = new URL(request.url);
  const rawCwd = url.searchParams.get('cwd') || '';
  if (!rawCwd) {
    return NextResponse.json({ error: 'Missing cwd' }, { status: 400 });
  }
  if (!path.isAbsolute(rawCwd)) {
    return NextResponse.json({ error: 'cwd must be an absolute path' }, { status: 400 });
  }

  try {
    // Home remains the baseline boundary. Projects outside home are accepted
    // only after a provider has recorded that exact project directory.
    const cwd = resolveAllowedProjectCwd(rawCwd, knownProjectDirectories());
    const query = (url.searchParams.get('q') || '').slice(0, 256);
    const rawLimitValue = url.searchParams.get('limit');
    const rawLimit = rawLimitValue === null ? Number.NaN : Number(rawLimitValue);
    const limit = Number.isFinite(rawLimit)
      ? Math.max(1, Math.min(500, Math.trunc(rawLimit)))
      : 200;
    const listing = await listProjectFiles(cwd, query, limit);
    return NextResponse.json(listing, {
      headers: { 'Cache-Control': 'no-store' },
    });
  } catch (error) {
    if (error instanceof ProjectFilesRequestError) {
      return NextResponse.json({ error: error.message }, { status: error.status });
    }
    return NextResponse.json({ error: 'Could not list project files' }, { status: 500 });
  }
}
