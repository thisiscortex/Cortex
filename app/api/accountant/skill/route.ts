import { NextResponse } from 'next/server';
import { getAccountantSkillSnapshot, saveAccountantSkill } from '@/lib/accountant-skill';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET() {
  try {
    return NextResponse.json(getAccountantSkillSnapshot());
  } catch (error) {
    return NextResponse.json({ error: error instanceof Error ? error.message : String(error) }, { status: 500 });
  }
}

export async function PUT(req: Request) {
  const body = await req.json().catch(() => ({}));
  try {
    return NextResponse.json(saveAccountantSkill(body.content));
  } catch (error) {
    return NextResponse.json({ error: error instanceof Error ? error.message : String(error) }, { status: 400 });
  }
}
