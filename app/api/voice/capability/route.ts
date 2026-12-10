import fs from 'node:fs';
import path from 'node:path';
import { NextResponse } from 'next/server';
import { normalizeEngineKind } from '@/lib/engines';
import type { EngineKind } from '@/lib/engines/types';
import { codexCliAuthStatusAsync } from '@/lib/codex-cli-auth';
import { DEFAULT_LOCAL_SESSION_CWD } from '@/lib/paths';
import { getScopedSessionSettings } from '@/lib/session-settings';
import { sessionCatalogHomeIdentity } from '@/lib/session-catalog/service';
import { loadSettings } from '@/lib/settings';
import { listRealtimeVoices } from '@/lib/voice/codex-realtime-session';
import { existingRealtimeExecutorDirectory } from '@/lib/voice/realtime-executor-session';
import { voiceFilterForRealtimePersona } from '@/lib/voice/persona';
import { readVoiceConversionStatus } from '@/lib/voice/voice-conversion-config';
import { voiceTtsState } from '@/lib/voice/model-gate';
import {
  hostedPcmProviderConfigured,
  localTtsAvailable,
  localTtsDaemonReady,
  localTtsRuntimeStatus,
  refreshLocalTtsAvailability,
  updateLocalTtsLease,
  waitForPcmProviderReady,
} from '@/lib/voice/tts-provider';
import {
  normalizeVoiceFilterPreset,
  supportsFreshRealtimeVoiceDraft,
  voiceOutputResolution,
  type VoiceCapability,
  type VoiceFilterPreset,
} from '@/lib/voice/types';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const REALTIME_ELIGIBILITY_CACHE_MS = 5 * 60_000;
const REALTIME_INELIGIBLE_CACHE_MS = 15_000;
const REALTIME_UNKNOWN_CACHE_MS = 10_000;
// Eligibility is account-scoped. Positive results live with the voice cache;
// terminal negatives and transient unknowns have short TTLs so a temporary
// app-server/update failure cannot poison voice selection for minutes.
type RealtimeEligibility = 'eligible' | 'ineligible' | 'unknown';
type RealtimeIneligibleReason = 'codex_not_signed_in' | 'no_realtime_voices';
let realtimeEligibilityCache: { expiresAt: number; value: RealtimeEligibility; reason?: RealtimeIneligibleReason } | null = null;

async function realtimeEligible(cwd: string): Promise<RealtimeEligibility> {
  if (realtimeEligibilityCache && realtimeEligibilityCache.expiresAt > Date.now()) {
    return realtimeEligibilityCache.value;
  }
  const auth = await codexCliAuthStatusAsync();
  if (auth.error) {
    realtimeEligibilityCache = { expiresAt: Date.now() + REALTIME_UNKNOWN_CACHE_MS, value: 'unknown' };
    return 'unknown';
  }
  if (!auth.loggedIn) {
    realtimeEligibilityCache = { expiresAt: Date.now() + REALTIME_INELIGIBLE_CACHE_MS, value: 'ineligible', reason: 'codex_not_signed_in' };
    return 'ineligible';
  }
  try {
    const voices = await listRealtimeVoices(cwd);
    const eligible = voices.v1.length > 0 && !!voices.defaultV1;
    realtimeEligibilityCache = {
      expiresAt: Date.now() + (eligible ? REALTIME_ELIGIBILITY_CACHE_MS : REALTIME_INELIGIBLE_CACHE_MS),
      value: eligible ? 'eligible' : 'ineligible',
      ...(eligible ? {} : { reason: 'no_realtime_voices' as const }),
    };
    return eligible ? 'eligible' : 'ineligible';
  } catch {
    realtimeEligibilityCache = { expiresAt: Date.now() + REALTIME_UNKNOWN_CACHE_MS, value: 'unknown' };
    return 'unknown';
  }
}

function realtimeWorkingDirectory(value: string | null): string | null {
  const cwd = value?.trim()
    ? path.resolve(value.trim().replace(/^~(?=$|\/)/, process.env.HOME || ''))
    : null;
  if (!cwd) return null;
  try {
    return fs.statSync(cwd).isDirectory() ? cwd : null;
  } catch {
    return null;
  }
}

function defaultDraftRealtimeProbeDirectory(): string {
  // Discovery only needs a real cwd for the app-server child; do not create
  // the draft directory while a passive capability preflight is running.
  return process.cwd();
}

function providerSessionWorkingDirectory(
  provider: EngineKind,
  slug: string,
  sessionId: string,
): string | null {
  return existingRealtimeExecutorDirectory(provider, slug, sessionId);
}

/**
 * Report the safe, currently-shippable voice path for a local agent session.
 * Codex owns realtime speech natively; sessions from other local providers use
 * the ephemeral Codex speech relay and keep their own Engine as the durable
 * executor. Supported fresh drafts mint their provider session on the first
 * handoff: Codex, Claude, Antigravity, Meta/Muse, and Grok.
 */
export async function GET(req: Request) {
  const url = new URL(req.url);
  // Right after a Codex sign-in the renderer asks for a fresh verdict.
  if (url.searchParams.get('recheckRealtime') === '1') realtimeEligibilityCache = null;
  if (url.searchParams.get('warm') === '1' && req.headers.get('x-cortex-voice-active') !== '1') {
    return NextResponse.json({ error: 'Active voice request required' }, { status: 403 });
  }
  if (url.searchParams.get('warm') === '1' && url.searchParams.get('refresh') === '1') {
    await refreshLocalTtsAvailability();
  }
  const requested = url.searchParams.get('engine');
  const engine = normalizeEngineKind(requested) || loadSettings().defaultProvider;
  const sessionId = url.searchParams.get('sessionId')?.trim() || '';
  const slug = url.searchParams.get('slug')?.trim() || '';
  const freshRealtimeDraft = !sessionId && supportsFreshRealtimeVoiceDraft(engine);
  const persistedSettings = sessionId ? getScopedSessionSettings({ provider: engine, providerHomeKey: sessionCatalogHomeIdentity(engine), sessionId }) : null;
  const storedOrRequestedFilter: VoiceFilterPreset = persistedSettings?.voiceFilter
    || normalizeVoiceFilterPreset(url.searchParams.get('voiceFilter'));
  const requestedVoiceFilter = voiceFilterForRealtimePersona(
    persistedSettings?.voicePersona ?? url.searchParams.get('voicePersona'),
    storedOrRequestedFilter,
  );
  const conversionStatus = readVoiceConversionStatus();
  const conversionManifest = conversionStatus.manifest;
  const voiceConversion = {
    requested: requestedVoiceFilter === 'voice-conversion',
    installed: conversionStatus.state === 'ready',
    hostedEligible: conversionManifest?.hosted === true,
    realtimeBenchEligible: conversionManifest?.realtimeBenchEligible === true,
    realtimeMode: conversionManifest?.realtimeMode || 'none',
    sourceVoice: undefined,
    sourceVoiceEligible: false,
  } as const;
  const voiceOutput = voiceOutputResolution(requestedVoiceFilter);
  const requestedCwd = freshRealtimeDraft ? realtimeWorkingDirectory(url.searchParams.get('cwd')) : null;
  const existingSessionCwd = sessionId && slug
    ? providerSessionWorkingDirectory(engine, slug, sessionId)
    : null;
  // The renderer asks for this only after an `auto` realtime-start failure, so
  // it can configure the actual local TTS state instead of guessing that Pocket
  // is unavailable.
  const forceLocal = url.searchParams.get('fallback') === 'local';
  // A supported fresh draft has no persisted thread id yet. The selected
  // provider creates it during the first relay handoff. Every supported draft must
  // use the realtime-first default instead of silently selecting local TTS.
  const preference = sessionId
    ? persistedSettings!.voiceMode
    : freshRealtimeDraft
      ? 'auto'
      : 'stt-tts';
  // A generic New session has no project cwd until its first typed turn. Give
  // Realtime the same safe default that /api/session/new will use, rather than
  // choosing local TTS on its first Start and only discovering Realtime after a
  // local turn has created a session.
  // Every existing session is bound to the provider-owned slug/id/cwd tuple;
  // never advertise realtime from an arbitrary renderer cwd and then reject it
  // only at start. A supported fresh draft is the exception because it has no
  // provider transcript yet and intentionally accepts the user's chosen cwd.
  const cwd = freshRealtimeDraft
    ? requestedCwd || DEFAULT_LOCAL_SESSION_CWD
    : existingSessionCwd;
  const probeCwd = freshRealtimeDraft
    ? requestedCwd || defaultDraftRealtimeProbeDirectory()
    : existingSessionCwd;
  if (sessionId && !forceLocal && !existingSessionCwd) {
    return NextResponse.json({
      code: 'executor_session_missing',
      error: 'The selected session directory could not be resolved. Reopen the session or restore its project folder; local speech installation cannot repair its identity.',
    }, { status: 400, headers: { 'Cache-Control': 'no-store' } });
  }
  const eligibility = !forceLocal && preference !== 'stt-tts' && cwd && probeCwd
    ? await realtimeEligible(probeCwd)
    : 'ineligible' as RealtimeEligibility;
  if (eligibility !== 'ineligible' && !forceLocal && preference !== 'stt-tts' && cwd && probeCwd) {
    const capability: VoiceCapability = {
      engine,
      mode: 'codex-realtime',
      stt: 'provider-native',
      tts: 'provider-native',
      ttsState: 'ready',
      duplex: true,
      reason: eligibility === 'unknown'
        ? 'Realtime voice availability is being verified; Start will show the concrete provider error if the service is temporarily unavailable.'
        : engine === 'codex'
        ? 'Voice runs inside your Codex session using OpenAI\'s realtime speech model. Interrupt any time.'
        : 'Realtime speech delegates work to your selected local provider session, preserving its tools, approvals, and transcript. Interrupt any time.',
      workingDirectory: cwd,
      voiceOutput,
      voiceConversion,
    };
    return NextResponse.json(capability, { headers: { 'Cache-Control': 'no-store' } });
  }
  // The composer reads this route passively. Probe installed packages without
  // loading Pocket's model; only a user's active voice start asks for warm=1.
  const localLeaseId = url.searchParams.get('warm') === '1' ? url.searchParams.get('lease') : null;
  if (localLeaseId) updateLocalTtsLease('keepalive', localLeaseId);
  await localTtsAvailable().catch(() => false);
  const hasPcm = url.searchParams.get('warm') === '1'
    ? await waitForPcmProviderReady().catch(() => false)
    : hostedPcmProviderConfigured() || localTtsDaemonReady();
  // Full duplex remains opt-in until the shipped acoustic path can reliably
  // distinguish the user from Jarvis playback on every output device. The
  // default half-duplex path rebuilds capture after playback and avoids feeding
  // assistant audio into the next Whisper utterance.
  const duplex = hasPcm && process.env.CORTEX_VOICE_DUPLEX === '1';
  const localStatus = localTtsRuntimeStatus();
  // The voice gate answers "is the offline voice here" from the filesystem, so a
  // passive composer read stays cheap and never starts Python.
  const gateState = await voiceTtsState().catch(() => null);
  const localVoice = gateState
    ? gateState.phase === 'unsupported' ? 'unsupported' as const : gateState.phase
    : undefined;
  const realtimeAttempted = !forceLocal && preference !== 'stt-tts' && !!cwd && !!probeCwd;
  const capability: VoiceCapability = {
    engine,
    mode: 'stt-tts',
    stt: 'local-whisper',
    tts: hasPcm ? 'pcm' : 'none',
    ttsState: hasPcm ? 'ready' : localStatus.state,
    duplex,
    reason: hasPcm
      ? duplex
        ? 'Continuous voice uses local Whisper and streamed PCM speech output with experimental barge-in enabled.'
        : 'Continuous voice uses local Whisper and streamed PCM speech output. The microphone pauses while Jarvis responds to keep transcription clean.'
      : localStatus.reason,
    voiceOutput,
    voiceConversion,
    realtime: realtimeAttempted ? eligibility : 'ineligible',
    realtimeReason: realtimeAttempted
      ? realtimeEligibilityCache?.reason ?? 'no_realtime_voices'
      : 'not_requested',
    ...(localVoice ? { localVoice } : {}),
  };
  return NextResponse.json(capability, { headers: { 'Cache-Control': 'no-store' } });
}
