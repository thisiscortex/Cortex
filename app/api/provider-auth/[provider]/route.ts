import { NextResponse } from 'next/server';
import { invalidateAgentModelCatalog } from '@/lib/agent-models';
import { isTrustedLoopbackIntentRequest, readBoundedJsonObject } from '@/lib/meta-model-api/request-security';
import {
  deleteProviderApiKey,
  isProviderAuthProvider,
  PROVIDER_AUTH_INTENT_HEADER,
  PROVIDER_AUTH_INTENT_VALUE,
  ProviderAuthValidationError,
  readProviderAuthStatus,
  saveProviderApiKey,
  setProviderAuthMode,
} from '@/lib/provider-auth';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
const NO_STORE = { 'Cache-Control': 'no-store' };

async function providerFrom(context: { params: Promise<{ provider: string }> }) {
  const { provider } = await context.params;
  return isProviderAuthProvider(provider) ? provider : null;
}

export async function GET(_request: Request, context: { params: Promise<{ provider: string }> }) {
  const provider = await providerFrom(context);
  if (!provider) return NextResponse.json({ error: 'Unsupported provider.' }, { status: 404, headers: NO_STORE });
  try { return NextResponse.json(readProviderAuthStatus(provider), { headers: NO_STORE }); }
  catch (error) {
    return NextResponse.json({ error: error instanceof Error ? error.message : 'Could not read provider authentication.' }, { status: 500, headers: NO_STORE });
  }
}

export async function PUT(request: Request, context: { params: Promise<{ provider: string }> }) {
  if (!isTrustedLoopbackIntentRequest(request, PROVIDER_AUTH_INTENT_HEADER, PROVIDER_AUTH_INTENT_VALUE)) {
    return NextResponse.json({ error: 'Provider authentication changes must be requested from Cortex.' }, { status: 403, headers: NO_STORE });
  }
  const provider = await providerFrom(context);
  if (!provider) return NextResponse.json({ error: 'Unsupported provider.' }, { status: 404, headers: NO_STORE });
  try {
    const body = await readBoundedJsonObject(request, 8 * 1024, 'Provider authentication');
    const hasKey = Object.prototype.hasOwnProperty.call(body, 'apiKey');
    const hasMode = Object.prototype.hasOwnProperty.call(body, 'mode');
    if (hasKey === hasMode) throw new ProviderAuthValidationError('Provide either apiKey or mode.');
    const status = hasKey ? saveProviderApiKey(provider, body.apiKey) : setProviderAuthMode(provider, body.mode);
    invalidateAgentModelCatalog(provider);
    return NextResponse.json(status, { headers: NO_STORE });
  } catch (error) {
    const status = (error as { status?: number }).status
      ?? (error instanceof ProviderAuthValidationError ? 400 : 500);
    return NextResponse.json({ error: error instanceof Error ? error.message : 'Could not update provider authentication.' }, { status, headers: NO_STORE });
  }
}

export async function DELETE(request: Request, context: { params: Promise<{ provider: string }> }) {
  if (!isTrustedLoopbackIntentRequest(request, PROVIDER_AUTH_INTENT_HEADER, PROVIDER_AUTH_INTENT_VALUE)) {
    return NextResponse.json({ error: 'Provider authentication changes must be requested from Cortex.' }, { status: 403, headers: NO_STORE });
  }
  const provider = await providerFrom(context);
  if (!provider) return NextResponse.json({ error: 'Unsupported provider.' }, { status: 404, headers: NO_STORE });
  try {
    const status = deleteProviderApiKey(provider);
    invalidateAgentModelCatalog(provider);
    return NextResponse.json(status, { headers: NO_STORE });
  } catch (error) {
    return NextResponse.json({ error: error instanceof Error ? error.message : 'Could not remove provider authentication.' }, { status: 500, headers: NO_STORE });
  }
}
