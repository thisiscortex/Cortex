import { NextResponse } from 'next/server';
import { type LocalLlmRuntime } from '@/lib/local-llm';
import { discoverLocalRuntimes, installLocalRuntime } from '@/lib/local-llm-runtime';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function POST(req: Request) {
  const body = await req.json().catch(() => ({}));
  const runtimeId = normalizeRuntimeId(body.runtimeId);
  if (!runtimeId) {
    return NextResponse.json({
      error: 'runtimeId must be ollama, lmstudio, or llamacpp',
    }, { status: 400 });
  }

  const result = await installLocalRuntime(runtimeId);
  const status = result.installStarted || result.runtime.installed || result.runtime.reachable ? 202 : 409;
  return NextResponse.json({
    ...result,
    runtimes: await discoverLocalRuntimes(),
  }, { status });
}

function normalizeRuntimeId(value: unknown): Exclude<LocalLlmRuntime, 'openai-compatible'> | null {
  return value === 'ollama' || value === 'lmstudio' || value === 'llamacpp' ? value : null;
}
