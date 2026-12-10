import fs from 'fs';
import path from 'path';
import { NextResponse } from 'next/server';
import { getEngine } from '@/lib/engines';
import { whatsappAccountForCwd } from '@/lib/messengers/whatsapp-accounts';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

function realPath(value: string): string {
  const resolved = path.resolve(value);
  try {
    return fs.realpathSync(resolved);
  } catch {
    return resolved;
  }
}

export async function GET(req: Request) {
  try {
    const url = new URL(req.url);
    const provider = url.searchParams.get('provider');
    const engine = getEngine(provider);
    if (engine.kind === 'codex') {
      // Warm the shared revision-gated header cache concurrently before the
      // synchronous listing below; misses simply fall back to on-demand reads.
      const { prefetchCodexHeaderFacts } = await import('@/lib/engines/codex');
      await prefetchCodexHeaderFacts();
    }
    const projects = engine.listProjects().map((project) => {
      const directory = engine.getProjectDirectory?.(project.slug);
      const account = directory ? whatsappAccountForCwd(directory) : null;
      return account ? { ...project, messengerAccountLabel: account.label } : project;
    });
    // Optional `cwd` filter: returns only the project whose working directory is
    // that folder. A slug is a lossy label, so a caller that owns a real path
    // (the Cortex Builder Develop tab listing its conversations) cannot match on
    // it — only the engine maps slug → directory.
    const cwd = url.searchParams.get('cwd');
    if (!cwd) return NextResponse.json(projects);
    if (!path.isAbsolute(cwd)) {
      return NextResponse.json({ error: 'cwd must be an absolute path' }, { status: 400 });
    }
    // Compare real paths: a caller that resolved its folder through realpath
    // (the Builder assistant bridge does) would otherwise miss a project whose
    // recorded directory still contains a symlinked component.
    const resolved = realPath(cwd);
    return NextResponse.json(projects.filter((project) => {
      const directory = engine.getProjectDirectory?.(project.slug);
      return !!directory && realPath(directory) === resolved;
    }));
  } catch (e: any) {
    return NextResponse.json({ error: e?.message || 'Could not load sessions' }, { status: 500 });
  }
}
