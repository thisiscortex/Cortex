import { DIAGNOSTIC_TTL_MS, DIAGNOSTIC_MAX_BYTES, DIAGNOSTIC_MAX_EVENTS } from './schema';
import { featureFacts, sameFeatureTarget, type FeatureRecord, type FeatureTarget, type FeatureIncident } from './features';

type Store = { records: Map<string, FeatureRecord>; apps: Map<string, string> };
declare global { var __cortexFeatureDiagnostics: Store | undefined; }
const store = globalThis.__cortexFeatureDiagnostics ??= { records: new Map(), apps: new Map() };
const terminal = new Set(['failed', 'unknown', 'succeeded', 'cancelled']);

function prune(): void {
  for (const [id, record] of store.records) if (record.capturedAt < Date.now() - DIAGNOSTIC_TTL_MS) store.records.delete(id);
  while (store.records.size > DIAGNOSTIC_MAX_EVENTS || new TextEncoder().encode(JSON.stringify([...store.records.values()])).byteLength > DIAGNOSTIC_MAX_BYTES) {
    const first = store.records.keys().next().value; if (!first) break; store.records.delete(first);
  }
  for (const [appId, id] of store.apps) if (!store.records.has(id)) store.apps.delete(appId);
}

export function beginFeatureRecord(target: FeatureTarget, action: string): FeatureRecord {
  const record: FeatureRecord = { version: 2, incidentId: crypto.randomUUID(), target,
    capturedAt: Date.now(), action: /^[a-z0-9-]{1,64}$/.test(action) ? action : 'unknown', state: 'running', timeline: [] };
  store.records.set(record.incidentId, record);
  featureStage(record, 'start', { platform: process.platform, architecture: process.arch });
  prune(); return record;
}

export function setCurrentAppRecord(record: FeatureRecord): void {
  if (record.target.feature === 'app-install') store.apps.set(record.target.appId, record.incidentId);
}

export function featureStage(record: FeatureRecord, stage: string, facts: Record<string, unknown> = {}): void {
  if (terminal.has(record.state) || !/^[a-z_]{1,40}$/.test(stage)) return;
  const clean = featureFacts(facts);
  record.capturedAt = Date.now();
  const last = record.timeline.at(-1);
  if (stage === 'http_response' && record.timeline.some(item => item.stage === stage && JSON.stringify(item.facts) === JSON.stringify(clean))) return;
  if (last?.stage === stage && JSON.stringify(last.facts) === JSON.stringify(clean)) return;
  if (last?.stage === stage && 'progress' in clean) record.timeline.pop();
  if (record.timeline.length >= 32) record.timeline.splice(1, 1);
  record.timeline.push({ at: Date.now(), stage, facts: clean });
  prune();
}

export function finishFeatureRecord(record: FeatureRecord, state: string, facts: Record<string, unknown> = {}): void {
  if (terminal.has(record.state)) return;
  featureStage(record, 'result', facts);
  record.state = terminal.has(state) ? state : 'unknown';
  prune();
}

export function currentAppRecord(appId: string): FeatureRecord | undefined {
  prune(); const id = store.apps.get(appId); return id ? store.records.get(id) : undefined;
}

export function readFeatureRecord(incident: FeatureIncident): FeatureRecord | null {
  prune(); const record = store.records.get(incident.incidentId);
  return record && sameFeatureTarget(record.target, incident.target) ? JSON.parse(JSON.stringify(record)) : null;
}

export function freezeFeatureRecord(record: FeatureRecord): FeatureIncident {
  // Freeze the evidence as well as its ID: ongoing polling owns the live record.
  const snapshot: FeatureRecord = JSON.parse(JSON.stringify(record));
  snapshot.incidentId = crypto.randomUUID(); snapshot.capturedAt = Date.now();
  if (!terminal.has(snapshot.state)) snapshot.state = 'unknown';
  store.records.set(snapshot.incidentId, snapshot); prune();
  return { version: 2, incidentId: snapshot.incidentId, target: snapshot.target, capturedAt: snapshot.capturedAt };
}
