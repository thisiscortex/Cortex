import { appInstallReadback } from './app-install';
import { beginFeatureRecord, featureStage, finishFeatureRecord, freezeFeatureRecord, readFeatureRecord } from './feature-store';
import { featureFacts, type FeatureIncident, type FeatureRecord, type FeatureTarget } from './features';

export const FEATURE_ADAPTERS = {
  'app-install': {
    title: 'Cortex app installation',
    guidance: 'Follow the app/operation stages. HTTP acceptance is not installation success. Distinguish dependency, download, integrity, activation, health, rollback and busy-service refusal. Never bypass signatures/hashes or delete user app data. Recommend existing Retry/Repair only; fresh receipt plus runtime health is required for success.',
  },
  'browser-use': {
    title: 'Cortex Browser Use',
    guidance: 'Correlate the exact page and navigation epoch with action/network/console metadata. Distinguish stale refs, navigation changes, waits, bridge failure and site failure. A timed-out click might already have submitted/sent/purchased: do not replay it. Do not read another tab, page content, credentials or response bodies.',
  },
  'session-operation': {
    title: 'Cortex session operation',
    guidance: 'Follow the exact session-operation stages. Distinguish source lookup, provider readiness, native surface acceptance, fork/export preparation and target adoption. Do not create, resend or replay an unknown operation. Verify the original session/fork readback before reporting recovery.',
  },
  'cli-update': {
    title: 'Cortex provider CLI update',
    guidance: 'Follow the exact provider/update operation. Distinguish approval, provider busy, external ownership, vendor process failure, cancellation and executable readback. Never substitute a command/path or retry an unknown outcome. A fresh explicit approval and executable readback are required before reporting recovery.',
  },
  'council-run': {
    title: 'Cortex AI Council run',
    guidance: 'Follow the exact approved Council operation. Distinguish roster resolution, member collection, blind ranking, chairman synthesis, cancellation and cleanup. A partial member response is not final success. Never rerun an unknown or failed council without a fresh explicit user choice.',
  },
  'computer-use-preview': {
    title: 'Cortex Computer Use live preview',
    guidance: 'Follow the exact provider-observed capture projection and cache stages. Distinguish a provider capture failure, missing/invalid image block, cache rejection, process restart/expiry and renderer image-load failure. Never request another capture, expose screenshot bytes, AX text, typed text or window titles. Recommend retrying capture only as an explicit new user action; a cache reference is not capture authority.',
  },
  'read-aloud': {
    title: 'Cortex Speak / Read Aloud',
    guidance: 'Follow the exact output-only speech attempt. Distinguish Codex login/feature access, SDP or peer negotiation, appendSpeech acceptance, missing inbound audio, playback failure, hosted/local fallback, cancellation and cleanup. Never request microphone access, replay text after audio may already have started, or claim a provider spoke without inbound audio evidence.',
  },
  'mcp-operation': {
    title: 'Cortex MCP manager operation',
    guidance: 'Diagnose the exact provider-scoped MCP manager attempt. Distinguish config parsing, provider CLI availability/login, directory/OAuth handoff, plugin lifecycle, transport failure and post-mutation readback. Do not repeat an add/remove/install/disable mutation with an unknown outcome; refresh provider state first and require readback before claiming recovery.',
  },
} as const;

export function capturedFeatureEvidence(incident: FeatureIncident): FeatureRecord {
  const record = readFeatureRecord(incident);
  if (!record) throw Object.assign(new Error('This diagnostic snapshot expired or belongs to another target.'), { status: 409 });
  return record;
}

export function captureUnknownFeature(target: FeatureTarget): FeatureIncident {
  const record = beginFeatureRecord(target, 'unknown');
  featureStage(record, 'evidence_unavailable', { source: 'no_captured_operation' });
  if (target.feature === 'app-install') {
    featureStage(record, 'current_readback', { source: 'current_recorded_state', ...appInstallReadback(target.appId) });
  }
  finishFeatureRecord(record, 'unknown');
  return freezeFeatureRecord(record);
}

export function captureExistingFeature(input: FeatureIncident): FeatureIncident {
  const record = capturedFeatureEvidence(input);
  if (record.target.feature === 'app-install') {
    if (record.timeline.length >= 32) record.timeline.splice(1, 1);
    record.timeline.push({ at: Date.now(), stage: 'current_readback', facts: featureFacts({
      source: 'current_recorded_state', ...appInstallReadback(record.target.appId),
    }) });
  }
  return freezeFeatureRecord(record);
}
