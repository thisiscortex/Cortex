import { NextResponse } from 'next/server';
import {
  defaultCrucixFilter,
  defaultCrucixRate,
  loadCrucixSubscriptions,
  newSubscriptionId,
  saveCrucixSubscriptions,
  DEFAULT_CRUCIX_PERMISSION_MODE,
  type CrucixSubscription,
} from '@/lib/crucix-subscriptions';
import path from 'path';
import { normalizeCrucixNewsFeed } from '@/lib/crucix-events';
import { CRUCIX_WORKSPACES_DIR } from '@/lib/paths';
import { crucixUrl } from '@/lib/crucix-env';
import { getCrucixSkill } from '@/lib/crucix-skill';
import { normalizeEngineKind } from '@/lib/engines';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * Identities already asserted right now, so a brand-new subscription does not
 * fire for every condition that was already true when it was created.
 *
 * Without this, a subscription made mid-day would treat the entire current state
 * of the world as brand-new on its first sweep and dispatch a flood.
 */
async function seedIdentities(): Promise<string[] | null> {
  try {
    const res = await fetch(crucixUrl('/api/data'), {
      signal: AbortSignal.timeout(10_000),
      headers: { Accept: 'application/json' },
    });
    if (!res.ok) return null;
    const payload = await res.json();
    return normalizeCrucixNewsFeed(payload).map((event) => event.identity);
  } catch {
    return null;
  }
}

export async function GET() {
  return NextResponse.json({ subscriptions: loadCrucixSubscriptions() });
}

export async function POST(req: Request) {
  try {
    const body = await req.json();
    const provider = normalizeEngineKind(body?.target?.provider) || 'claude';
    if (provider === 'meta') {
      throw new Error('Meta is not available for unattended Crucix subscriptions yet. Choose another provider.');
    }
    const dirName = body?.skill?.dirName;
    if (typeof dirName !== 'string' || !dirName) throw new Error('Pick a skill for this subscription.');
    const skill = getCrucixSkill(dirName);
    if (!skill) throw new Error(`Skill "${dirName}" does not exist.`);

    const now = new Date().toISOString();
    const subscription: CrucixSubscription = {
      id: newSubscriptionId(),
      name: typeof body?.name === 'string' && body.name.trim() ? body.name.trim() : skill.skillName,
      enabled: body?.enabled !== false,
      createdAt: now,
      updatedAt: now,
      // The conversation is created on the first event, not now: creating it
      // here would mean an empty thread for a subscription that may never match
      // anything. `cwd` is its own workspace rather than a real project, because
      // these turns run unattended and usually with full permissions.
      target: {
        provider,
        cwd: path.join(CRUCIX_WORKSPACES_DIR, skill.dirName),
        slug: null,
        sessionId: null,
      },
      filter: { ...defaultCrucixFilter(), ...(body?.filter || {}) },
      skill: { dirName: skill.dirName, skillName: skill.skillName },
      rate: { ...defaultCrucixRate(), ...(body?.rate || {}) },
      permissionMode: body?.permissionMode || DEFAULT_CRUCIX_PERMISSION_MODE,
      state: {
        lastFiredAt: null,
        lastEventId: null,
        firedWindow: [],
        droppedSinceLastTurn: 0,
        lastError: null,
        seededIdentities: await seedIdentities(),
      },
    };

    const subscriptions = loadCrucixSubscriptions();
    subscriptions.push(subscription);
    saveCrucixSubscriptions(subscriptions);
    return NextResponse.json({ subscription });
  } catch (error) {
    return NextResponse.json(
      { error: error instanceof Error ? error.message : 'Could not create the subscription' },
      { status: 400 },
    );
  }
}

export async function PATCH(req: Request) {
  try {
    const body = await req.json();
    const subscriptions = loadCrucixSubscriptions();
    const target = subscriptions.find((s) => s.id === body?.id);
    if (!target) throw new Error('Subscription not found.');

    if (typeof body.name === 'string' && body.name.trim()) target.name = body.name.trim();
    if (typeof body.enabled === 'boolean') target.enabled = body.enabled;
    if (body.filter) target.filter = { ...target.filter, ...body.filter };
    if (body.rate) target.rate = { ...target.rate, ...body.rate };
    if (body.permissionMode) target.permissionMode = body.permissionMode;
    if (typeof body?.skill?.dirName === 'string') {
      const skill = getCrucixSkill(body.skill.dirName);
      if (!skill) throw new Error(`Skill "${body.skill.dirName}" does not exist.`);
      target.skill = { dirName: skill.dirName, skillName: skill.skillName };
    }
    target.updatedAt = new Date().toISOString();

    saveCrucixSubscriptions(subscriptions);
    return NextResponse.json({ subscription: target });
  } catch (error) {
    return NextResponse.json(
      { error: error instanceof Error ? error.message : 'Could not update the subscription' },
      { status: 400 },
    );
  }
}

export async function DELETE(req: Request) {
  const id = new URL(req.url).searchParams.get('id');
  const subscriptions = loadCrucixSubscriptions();
  const next = subscriptions.filter((s) => s.id !== id);
  saveCrucixSubscriptions(next);
  return NextResponse.json({ ok: true, subscriptions: next });
}
