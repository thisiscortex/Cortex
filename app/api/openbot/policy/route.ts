import { NextResponse } from 'next/server';
import { BOUNDARIES_PRESET, DEFAULT_POLICY, loadPolicy, savePolicy } from '@/lib/openbot-policy';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET() {
  return NextResponse.json({
    policy: loadPolicy(),
    presets: { default: DEFAULT_POLICY, boundaries: BOUNDARIES_PRESET },
  });
}

export async function PUT(req: Request) {
  try {
    const body = await req.json();
    return NextResponse.json({ policy: savePolicy(body) });
  } catch (error) {
    // A rule that does not evaluate is rejected here rather than stored and
    // discovered at the next action, when it would fail closed and refuse
    // everything with no obvious cause.
    return NextResponse.json(
      { error: error instanceof Error ? error.message : 'That policy could not be saved' },
      { status: 400 },
    );
  }
}
