import { NextResponse } from 'next/server';
import { needsVoiceModelResult } from '@/lib/voice/model-gate';
import { hostedPcmProviderConfigured, synthesizePcm } from '@/lib/voice/tts-provider';
import { readVoiceConversionStatus } from '@/lib/voice/voice-conversion-config';
import { normalizeVoiceFilterPreset, type VoiceFilterPreset } from '@/lib/voice/types';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * Streams raw 24 kHz 16-bit mono PCM for one speech chunk. Provider resolution
 * defaults to the offline Pocket Jarvis clone without a key (once downloaded);
 * configured ElevenLabs / OpenAI providers take priority — see
 * lib/voice/tts-provider.ts. Returns 204 when no provider can speak; the
 * renderer intentionally stays silent instead of using OS/browser speech so a
 * conversation never changes voices. When nothing is configured AND the local
 * voice is not downloaded, the answer is the typed `needs_voice_model` result
 * (409) so the renderer can ask once instead of staying silent for good.
 */
export async function POST(req: Request) {
  const body = await req.json().catch(() => ({}));
  const text = typeof body.text === 'string' ? body.text.trim() : '';
  if (!text) return new NextResponse(null, { status: 204 });
  const voiceFilter: VoiceFilterPreset = normalizeVoiceFilterPreset(body.voiceFilter);

  const result = await synthesizePcm({
    text,
    lang: typeof body.lang === 'string' ? body.lang : undefined,
    instruction: typeof body.instruction === 'string' ? body.instruction : undefined,
  }).catch(() => null);

  if (!result) {
    if (!hostedPcmProviderConfigured()) {
      const needs = await needsVoiceModelResult();
      if (needs) return NextResponse.json(needs, { status: 409, headers: { 'Cache-Control': 'no-store' } });
    }
    return new NextResponse(null, { status: 204 });
  }

  const conversion = readVoiceConversionStatus();
  const conversionRequested = voiceFilter === 'voice-conversion';
  const conversionState = result.provider === 'local'
    ? 'pocket-skip' /* legacy wire name: local PCM voice needs no conversion */
    : conversionRequested && conversion.state === 'ready'
      ? 'unavailable-bypass'
      : conversionRequested
        ? 'unavailable-bypass'
        : 'ready';

  return new Response(result.stream, {
    headers: {
      'Content-Type': 'audio/pcm; rate=24000',
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
      'X-Voice-Provider': result.provider,
      'X-Voice-Conversion-Requested': conversionRequested ? 'true' : 'false',
      'X-Voice-Conversion-Active': 'false',
      'X-Voice-Conversion-State': conversionState,
    },
  });
}
