import { createHash } from 'node:crypto';
import {
  readSessionTranscriptPage, sessionTranscriptPageValidation, sessionTranscriptPageValidationFacts, sessionTranscriptPageBody,
  type ReadSessionTranscriptPageInput, type SessionTranscriptPageValidationFacts,
} from './page-service';

interface Validator { etag: string; fingerprint: string; facts: SessionTranscriptPageValidationFacts }
const root = globalThis as typeof globalThis & { __cortexTranscriptPageValidators?: Map<string, Validator> };
const validators = root.__cortexTranscriptPageValidators ??= new Map<string, Validator>();
const MAX_VALIDATORS = 512;

/** Retain only validators/facts, never transcript bodies. 304 bypasses the worker. */
export async function sessionTranscriptPageHttp(input: ReadSessionTranscriptPageInput, ifNoneMatch: string | null): Promise<Response> {
  const key = JSON.stringify([input.provider, input.slug, input.sessionId, input.cursor, input.limit, input.direction, input.preview ?? null]);
  const prior = validators.get(key);
  const started = performance.now();
  const fingerprint = prior && ifNoneMatch ? sessionTranscriptPageValidation(input, prior.facts) : null;
  const revisionMs = performance.now() - started;
  if (prior && fingerprint === prior.fingerprint && ifNoneMatch?.split(',').some(tag => tag.trim().replace(/^W\//, '') === prior.etag || tag.trim() === '*')) {
    return new Response(null, { status: 304, headers: { 'Cache-Control': 'no-store', ETag: prior.etag, 'Server-Timing': `revision;dur=${revisionMs.toFixed(3)}` } });
  }
  const parsing = performance.now();
  const timings: Record<string, number> = {};
  const page = await readSessionTranscriptPage({ ...input, timings });
  const hashing = performance.now();
  const body = sessionTranscriptPageBody(page);
  const etag = `"${createHash('sha256').update(key).update('\0').update(body).digest('hex')}"`;
  timings.body_hash = performance.now() - hashing;
  const bookkeeping = performance.now();
  const facts = sessionTranscriptPageValidationFacts(page);
  if (facts) {
    validators.delete(key);
    validators.set(key, { etag, fingerprint: facts.fingerprint, facts });
    while (validators.size > MAX_VALIDATORS) validators.delete(validators.keys().next().value!);
  }
  timings.validator_store = performance.now() - bookkeeping;
  return new Response(body, { headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', ETag: etag,
    'Server-Timing': `revision;dur=${revisionMs.toFixed(3)}, parse;dur=${(performance.now() - parsing).toFixed(3)}, ${Object.entries(timings).map(([name, ms]) => `${name};dur=${ms.toFixed(3)}`).join(', ')}` } });
}
