import { NextResponse } from 'next/server';
import { isTrustedLoopbackIntentRequest } from '@/lib/meta-model-api/request-security';
import {
  isSignOutProvider,
  PROVIDER_SIGN_OUT_INTENT_HEADER,
  PROVIDER_SIGN_OUT_INTENT_VALUE,
  readProviderLoginState,
  signOutProvider,
} from '@/lib/provider-signout';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
const NO_STORE = { 'Cache-Control': 'no-store' };

type Context = { params: Promise<{ provider: string }> };

async function providerFrom(context: Context) {
  const { provider } = await context.params;
  return isSignOutProvider(provider) ? provider : null;
}

/** The provider's subscription sign-in, ignoring any Cortex API key. */
export async function GET(_request: Request, context: Context) {
  const provider = await providerFrom(context);
  if (!provider) return NextResponse.json({ error: 'Unsupported provider.' }, { status: 404, headers: NO_STORE });
  try {
    return NextResponse.json(await readProviderLoginState(provider), { headers: NO_STORE });
  } catch (error) {
    return NextResponse.json(
      { error: error instanceof Error ? error.message : 'Could not read the sign-in state.' },
      { status: 500, headers: NO_STORE },
    );
  }
}

/** Signs the provider CLI out. Returns the state read back after logout. */
export async function POST(request: Request, context: Context) {
  if (!isTrustedLoopbackIntentRequest(request, PROVIDER_SIGN_OUT_INTENT_HEADER, PROVIDER_SIGN_OUT_INTENT_VALUE)) {
    return NextResponse.json({ error: 'Sign-out must be requested from Cortex.' }, { status: 403, headers: NO_STORE });
  }
  const provider = await providerFrom(context);
  if (!provider) return NextResponse.json({ error: 'Unsupported provider.' }, { status: 404, headers: NO_STORE });
  try {
    return NextResponse.json(await signOutProvider(provider), { headers: NO_STORE });
  } catch (error) {
    const status = (error as { status?: number }).status ?? 500;
    return NextResponse.json(
      { error: error instanceof Error ? error.message : 'Could not sign out.' },
      { status, headers: NO_STORE },
    );
  }
}
