import { NextResponse } from 'next/server';
import {
  probeLocalEndpoint,
  publicLocalLlmSettings,
} from '@/lib/local-llm';
import { discoverLocalRuntimes } from '@/lib/local-llm-runtime';
import { loadSettings, saveSettings } from '@/lib/settings';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET() {
  const settings = loadSettings();
  const local = settings.localLlm;
  const runtimes = await discoverLocalRuntimes();

  if (!local.baseUrl) {
    const detected = runtimes
      .filter((runtime) => runtime.reachable)
      .map((runtime) => ({
        baseUrl: runtime.baseUrl,
        label: runtime.label,
        reachable: runtime.reachable,
        models: runtime.models,
        runtime: runtime.runtimeId,
      }));
    return NextResponse.json({
      configured: false,
      settings: publicLocalLlmSettings(local),
      detected,
      runtimes,
    });
  }

  const probe = await probeLocalEndpoint({
    baseUrl: local.baseUrl,
    apiKey: local.apiKey,
    timeoutMs: 1_500,
  });
  if (probe.reachable) {
    const refreshed = loadSettings();
    refreshed.localLlm = {
      ...refreshed.localLlm,
      cachedModels: probe.models,
      label: refreshed.localLlm.label || probe.label,
      lastCheckedAt: Date.now(),
    };
    saveSettings(refreshed);
  }

  return NextResponse.json({
    configured: true,
    settings: publicLocalLlmSettings(loadSettings().localLlm),
    ...probe,
    modelCount: probe.models.length,
    runtimes,
  });
}
