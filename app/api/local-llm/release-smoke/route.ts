import { NextResponse } from 'next/server';
import { startLocalLlmAdapter } from '@/lib/local-llm-adapter';
import { pickLocalChatModel, probeLocalEndpoint } from '@/lib/local-llm';
import { loadSettings } from '@/lib/settings';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * Packaged-release probe for Cortex's OpenAI Responses -> local chat adapter.
 * The route is deliberately absent from the normal runtime contract: without
 * the launch-only CI flag it returns the same response as an unknown endpoint.
 */
export async function POST(req: Request) {
  if (process.env.CORTEX_WINDOWS_RELEASE_SMOKE !== '1') {
    return NextResponse.json({ error: 'Not found' }, { status: 404 });
  }

  const settings = loadSettings().localLlm;
  if (!settings.baseUrl) {
    return NextResponse.json({ error: 'Local LLM endpoint is not configured' }, { status: 400 });
  }
  const body = await req.json().catch(() => ({}));
  const prompt = typeof body.prompt === 'string' ? body.prompt.slice(0, 2_000) : 'Cortex release smoke';
  const probe = await probeLocalEndpoint({
    baseUrl: settings.baseUrl,
    apiKey: settings.apiKey,
    timeoutMs: 2_000,
  });
  if (!probe.reachable) {
    return NextResponse.json({ error: probe.error || 'Local LLM endpoint is not reachable' }, { status: 503 });
  }
  const model = pickLocalChatModel(probe.models.length ? probe.models : settings.cachedModels);
  if (!model) return NextResponse.json({ error: 'Local LLM endpoint has no chat model' }, { status: 400 });

  const adapter = await startLocalLlmAdapter({
    settings: { ...settings, cachedModels: probe.models.length ? probe.models : settings.cachedModels },
    model,
  });
  try {
    const response = await fetch(`${adapter.baseUrl}/responses`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ model, input: prompt, stream: false }),
    });
    const payload = await response.json().catch(() => ({}));
    return NextResponse.json({ ok: response.ok, model, response: payload }, { status: response.status });
  } finally {
    await adapter.close();
  }
}
