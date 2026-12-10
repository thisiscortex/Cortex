import { NextResponse } from 'next/server';
import {
  createCrucixSkill,
  deleteCrucixSkill,
  getCrucixSkill,
  listCrucixSkills,
  saveCrucixSkill,
} from '@/lib/crucix-skill';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

// Skill CRUD for the Crucix settings modal.
//
// Credential VALUES never travel in a response: the list and detail payloads
// carry only the key names plus `envConfigured`. Values are write-only, posted in
// a PUT and never read back, the same contract lib/dopamine-config.ts uses for
// the Hyperliquid signing key.

export async function GET(req: Request) {
  const dirName = new URL(req.url).searchParams.get('dirName');
  if (!dirName) return NextResponse.json({ skills: listCrucixSkills() });

  const skill = getCrucixSkill(dirName);
  if (!skill) return NextResponse.json({ error: 'Skill not found' }, { status: 404 });
  return NextResponse.json({ skill });
}

export async function POST(req: Request) {
  try {
    const body = await req.json();
    return NextResponse.json({ skill: createCrucixSkill(body?.dirName, body?.skillName) });
  } catch (error) {
    return NextResponse.json(
      { error: error instanceof Error ? error.message : 'Could not create the skill' },
      { status: 400 },
    );
  }
}

export async function PUT(req: Request) {
  try {
    const body = await req.json();
    const env = body?.env && typeof body.env === 'object' && !Array.isArray(body.env)
      ? Object.fromEntries(
        Object.entries(body.env as Record<string, unknown>).map(([k, v]) => [k, String(v ?? '')]),
      )
      : undefined;
    return NextResponse.json({
      skill: saveCrucixSkill({ dirName: body?.dirName, content: body?.content, env }),
    });
  } catch (error) {
    return NextResponse.json(
      { error: error instanceof Error ? error.message : 'Could not save the skill' },
      { status: 400 },
    );
  }
}

export async function DELETE(req: Request) {
  const dirName = new URL(req.url).searchParams.get('dirName');
  try {
    if (!dirName) throw new Error('dirName is required');
    deleteCrucixSkill(dirName);
    return NextResponse.json({ ok: true, skills: listCrucixSkills() });
  } catch (error) {
    return NextResponse.json(
      { error: error instanceof Error ? error.message : 'Could not delete the skill' },
      { status: 400 },
    );
  }
}
