import { NextResponse } from 'next/server';
import { listCortexSkillsForSurface, renderCortexSkillIndex } from '@/lib/cortex-skills/registry';
import type { CortexCapabilitySurface } from '@/lib/cortex-skills/types';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

// The always-injected index of Cortex's own capability guides. The universal
// reader MCP resolves one full body through the matching surface-scoped route.
export async function GET(req: Request) {
  const url = new URL(req.url);
  const origin = url.origin;
  const surface: CortexCapabilitySurface = url.searchParams.get('surface') === 'builder' ? 'builder' : 'cortex';
  if (url.searchParams.get('format') === 'json') {
    return NextResponse.json({
      surface,
      skills: listCortexSkillsForSurface(surface).map(({ name, description, requires }) => ({ name, description, requires })),
    });
  }
  return new NextResponse(renderCortexSkillIndex(origin, surface), {
    headers: { 'Content-Type': 'text/plain; charset=utf-8' },
  });
}
