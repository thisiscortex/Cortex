import { NextResponse } from 'next/server';
import { exactObject, isMcpRequest, jsonBody, withBuilder } from '@/lib/builder/guard';
import { requestBuilderOverlay } from '@/lib/builder/store';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * A non-mutating MCP-to-renderer handoff. It intentionally accepts only the
 * private Builder bridge token so a normal browser request cannot make the
 * release studio pop open. The optional external URL is fixed to GitHub's
 * Device Flow page; this route cannot become a general-purpose URL opener.
 * Agent-started sign-in deliberately sets openOverlay=false so the existing
 * sticky ChatView status remains the progress surface. The renderer consumes
 * the short-lived status hint once.
 */
export async function POST(req: Request) {
  if (!isMcpRequest(req)) {
    return NextResponse.json({ error: 'Only the Cortex Builder MCP can request the Builder overlay' }, { status: 403 });
  }
  return withBuilder(async () => {
    const body = exactObject<{ externalUrl?: string; openOverlay?: boolean }>(
      await jsonBody(req),
      ['externalUrl', 'openOverlay'],
    );
    if (body.externalUrl !== undefined && body.externalUrl !== 'https://github.com/login/device') {
      throw new Error('Unsupported Builder external URL');
    }
    if (body.openOverlay !== undefined && typeof body.openOverlay !== 'boolean') {
      throw new Error('Invalid Builder overlay preference');
    }
    return {
      overlayOpenRequest: requestBuilderOverlay(body.externalUrl || null, body.openOverlay !== false),
    };
  });
}
