import path from 'path';
import { NextResponse } from 'next/server';
import { modelLedgerPath } from '@/lib/models/ledger';
import { isTrustedModelsMutation } from '@/lib/models/request-security';
import {
  cancelVoiceModelDownload,
  startVoiceModelDownload,
  voiceTtsState,
} from '@/lib/voice/model-gate';
import { migrateLegacyVoiceOnce } from '@/lib/voice/migrate-legacy-voice';
import { voiceTtsRoot } from '@/lib/voice/pocket/manifest';
import { refreshLocalTtsAvailability } from '@/lib/voice/tts-provider';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const NO_STORE = { 'Cache-Control': 'no-store' };

/**
 * The offline Pocket voice gate (lib/voice/model-gate.ts).
 *
 * GET           -> VoiceModelState (cheap filesystem readback; poll for progress)
 * POST download -> start or join THE download; needs `consent: true`
 * POST cancel   -> stop it; the partial file is kept and resumed next time
 */
let migrationScheduled = false;
/** One-time removal of Qwen3-TTS leftovers and the duplicate Pocket weights (lib/voice/migrate-legacy-voice.ts). */
function scheduleLegacyVoiceMigration(): void {
  if (migrationScheduled) return;
  migrationScheduled = true;
  setTimeout(() => { migrateLegacyVoiceOnce({ dataDir: path.dirname(voiceTtsRoot()), ledgerPath: modelLedgerPath() }); }, 0).unref?.();
}

export async function GET() {
  scheduleLegacyVoiceMigration();
  const state = await voiceTtsState();
  if (state.phase === 'ready') await refreshLocalTtsAvailability();
  return NextResponse.json(state, { headers: NO_STORE });
}

export async function POST(req: Request) {
  if (!isTrustedModelsMutation(req)) {
    return NextResponse.json({ error: 'Voice model changes must come from the Cortex window.' }, { status: 403, headers: NO_STORE });
  }
  const body = await req.json().catch(() => null) as { action?: unknown; consent?: unknown } | null;
  if (body?.action === 'cancel') {
    const cancelled = cancelVoiceModelDownload();
    return NextResponse.json({ cancelled, state: await voiceTtsState() }, { headers: NO_STORE });
  }
  if (body?.action !== 'download') {
    return NextResponse.json({ error: 'Unknown action.' }, { status: 400, headers: NO_STORE });
  }
  try {
    const finished = startVoiceModelDownload({ consent: body.consent === true });
    // The renderer polls GET; do not hold this request open for gigabytes.
    finished.then(() => refreshLocalTtsAvailability(), () => undefined);
  } catch (error) {
    return NextResponse.json({ error: error instanceof Error ? error.message : 'Could not start the download.' }, { status: 500, headers: NO_STORE });
  }
  // startVoiceModelDownload rejects (as a promise) for consent/platform errors; surface them now.
  const state = await voiceTtsState();
  if (state.phase === 'unsupported') return NextResponse.json(state, { status: 409, headers: NO_STORE });
  if (body.consent !== true) return NextResponse.json({ error: 'consent_required', state }, { status: 400, headers: NO_STORE });
  return NextResponse.json(state, { status: 202, headers: NO_STORE });
}
