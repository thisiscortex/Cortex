import { NextResponse } from 'next/server';
import { getCortexSkill, listCortexSkillsForSurface, renderCortexSkillBody } from '@/lib/cortex-skills/registry';
import type { CortexCapabilitySurface } from '@/lib/cortex-skills/types';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const NAME_PATTERN = /^[a-z0-9-]+$/;

export async function GET(req: Request, { params }: { params: Promise<{ name: string }> }) {
  const { name } = await params;
  const url = new URL(req.url);
  const origin = url.origin;
  const surface: CortexCapabilitySurface = url.searchParams.get('surface') === 'builder' ? 'builder' : 'cortex';
  const valid = listCortexSkillsForSurface(surface).map((skill) => skill.name);
  if (!NAME_PATTERN.test(name) || !valid.includes(name) || !getCortexSkill(name)) {
    return NextResponse.json(
      { error: `Unknown ${surface} capability guide: ${name}`, surface, valid },
      { status: 404 },
    );
  }
  const body = renderCortexSkillBody(name, origin) || '';
  return new NextResponse(body, { headers: { 'Content-Type': 'text/markdown; charset=utf-8' } });
}
