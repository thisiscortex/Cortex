import { NextResponse } from 'next/server';
import fs from 'node:fs';
import { CUA_DRIVER_BUNDLED_SOURCE_DIR } from '@/lib/paths';
import { resolveInside } from '@/lib/cua-driver/fs';
import { validateCuaDriverRuntimeDescriptor } from '@/lib/cua-driver/runtime-manifest';
import { isCuaDriverInstalled } from '@/lib/cua-driver/doctor';
import { readLiveUsageQuota } from '@/lib/usage/quota';
import { readMacPermissions, revealMacPermission } from '@/lib/cua/permission-bridge';
import { diveProbeIdentity, isDivePermissionTarget } from '@/lib/voice/dive-plan-gate';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
const headers = { 'Cache-Control': 'no-store' };

function identityOf(url: URL) {
  return {
    provider: url.searchParams.get('provider') ?? '',
    slug: url.searchParams.get('slug') ?? '',
    sessionId: url.searchParams.get('sessionId') ?? '',
  };
}

/** The CUA driver ships the computer tools Dive drives with. Best-effort:
 * any failure reads as not-installed and the button explains itself. */
function driverInstalled(): boolean {
  try {
    const descriptorPath = resolveInside(CUA_DRIVER_BUNDLED_SOURCE_DIR, 'runtime-descriptor.json');
    const descriptor = validateCuaDriverRuntimeDescriptor(JSON.parse(fs.readFileSync(descriptorPath, 'utf8')));
    return isCuaDriverInstalled(descriptor);
  } catch {
    return false;
  }
}

/**
 * Dive preflight: one call tells the Dive button whether a voice-driven
 * computer turn can run right now — ChatGPT plan plus Cortex's own platform
 * prerequisites. macOS additionally requires Accessibility and Screen
 * Recording; Windows must not call the macOS permission bridge. Probe failures
 * stay local to their field so one unavailable bridge cannot erase a valid
 * plan result.
 */
export async function GET(request: Request) {
  const url = new URL(request.url);
  const { provider, slug, sessionId } = identityOf(url);
  try {
    const [planType, perms] = await Promise.all([
      provider === 'codex'
        ? readLiveUsageQuota('codex').then((result) => result.quota?.planType ?? null).catch(() => null)
        : Promise.resolve(null),
      provider === 'codex' && process.platform === 'darwin'
        ? readMacPermissions(diveProbeIdentity(provider, slug, sessionId)).catch(() => ({
          platform: 'darwin' as const,
          accessibility: 'unknown' as const,
          screenRecording: 'unknown' as const,
        }))
        : Promise.resolve({ platform: process.platform, accessibility: 'unknown', screenRecording: 'unknown' } as const),
    ]);
    return NextResponse.json({
      ok: true,
      platform: process.platform === 'darwin' || process.platform === 'win32' ? process.platform : 'unknown',
      planType,
      accessibility: perms.accessibility,
      screenRecording: perms.screenRecording,
      driverInstalled: driverInstalled(),
    }, { headers });
  } catch {
    return NextResponse.json({
      ok: false,
      platform: process.platform === 'darwin' || process.platform === 'win32' ? process.platform : 'unknown',
      planType: null,
      accessibility: 'unknown',
      screenRecording: 'unknown',
      driverInstalled: false,
    }, { headers });
  }
}

const MAX_BODY_BYTES = 4 * 1024;

/**
 * Permission request: the user clicked Dive while a grant is missing, so open
 * the exact macOS pane (or show the native prompt) for that grant. The click
 * itself is the consent — no extra confirmation. Never claims anything about
 * the grant; the client re-probes with GET afterwards.
 */
export async function POST(request: Request) {
  try {
    const text = await request.text();
    if (Buffer.byteLength(text) > MAX_BODY_BYTES) {
      return NextResponse.json({ ok: false, error: 'request_too_large' }, { status: 413, headers });
    }
    const body = (JSON.parse(text) as Record<string, unknown> | null) ?? null;
    const target = body?.target;
    const provider = body?.provider;
    const slug = body?.slug;
    const sessionId = body?.sessionId;
    if (!isDivePermissionTarget(target) || provider !== 'codex' || typeof slug !== 'string' || typeof sessionId !== 'string') {
      return NextResponse.json({ ok: false, error: 'invalid_arguments' }, { status: 400, headers });
    }
    if (process.platform !== 'darwin') {
      return NextResponse.json({ ok: false, error: 'unsupported_platform' }, { status: 409, headers });
    }
    const opened = await revealMacPermission(diveProbeIdentity(provider, slug, sessionId), target);
    return NextResponse.json({ ok: opened, opened: target }, { headers });
  } catch {
    return NextResponse.json({ ok: false, error: 'reveal_failed' }, { status: 502, headers });
  }
}
