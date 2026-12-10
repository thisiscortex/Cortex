// "Submit to the Cortex App Store": a builder sends a published release to the
// thisiscortex team for review. The hosted route (thisiscortex /api/app-submissions)
// appends one row to the team's Google Sheet with status `pending`; review and
// listing happen there later. Here we validate, forward, and keep the last
// submission per target so the release studio can show it and prefill a resubmit.

import path from 'path';
import { BUILDER_DIR, builderState, readJsonFile, targetRecord, writePrivateJson } from './store';
import buildVersion from '@/version.json';

export const SUBMISSIONS_FILE = path.join(BUILDER_DIR, 'submissions.json');
const HOSTED_TIMEOUT_MS = 20_000;

export const LIMITS = { appName: 60, description: 2_000, email: 254, url: 500 } as const;
export const MIN_DESCRIPTION = 20;
export const MAX_PRICE_USD = 999;

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export interface AppSubmissionInput {
  appName: string;
  description: string;
  /** null = free. Otherwise USD, two decimals. */
  priceUsd: number | null;
  macDownloadUrl: string | null;
  windowsDownloadUrl: string | null;
  contactEmail: string;
}

export type ReviewStatus = 'pending' | 'approved' | 'rejected' | 'published' | 'canceled';
const REVIEW_STATUSES: ReviewStatus[] = ['pending', 'approved', 'rejected', 'published', 'canceled'];
const STATUS_REFRESH_MS = 60_000;

/** What a mini app's App Store submission adds: the listing and the release its
 *  Store preflight verified (miniapps/store/submission.ts). */
export interface StoreSubmissionFields {
  appId: string;
  version: string;
  tagline: string;
  shortDescription: string;
  category: string;
  releaseUrl: string;
  packageSha256: string;
  manifestSha256: string;
  signing: 'adhoc' | 'developer-id';
  teamId: string | null;
  platforms: string;
  minCortexApi: string;
}

export interface AppSubmission extends AppSubmissionInput {
  store?: StoreSubmissionFields;
  id: string;
  status: ReviewStatus;
  /** What the reviewer wrote in the sheet (shown, e.g. why it was rejected). */
  reviewNotes?: string;
  /** When the status was last read from thisiscortex. */
  checkedAt?: number;
  submittedAt: number;
  targetId: string;
  releaseRepo: string;
  tag: string;
}

export class SubmissionError extends Error {
  constructor(readonly code: string, message: string, readonly status = 400) {
    super(message);
  }
}

function text(value: unknown, field: string, max: number, min = 1): string {
  const out = typeof value === 'string' ? value.trim() : '';
  if (out.length < min) {
    throw new SubmissionError('invalid_field', min > 1 ? `${field} needs at least ${min} characters.` : `${field} is required.`);
  }
  if (out.length > max) throw new SubmissionError('invalid_field', `${field} is too long (at most ${max} characters).`);
  return out;
}

/** A download link must be https and point at a release of the repository
 *  Builder published to, so a submission cannot advertise someone else's file. */
export function checkDownloadUrl(value: unknown, releaseRepo: string, label: string): string | null {
  const raw = typeof value === 'string' ? value.trim() : '';
  if (!raw) return null;
  if (raw.length > LIMITS.url) throw new SubmissionError('invalid_field', `${label} is too long.`);
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new SubmissionError('invalid_field', `${label} is not a valid link.`);
  }
  const prefix = `/${releaseRepo.toLowerCase()}/releases/`;
  if (url.protocol !== 'https:' || url.hostname !== 'github.com' || !url.pathname.toLowerCase().startsWith(prefix)) {
    throw new SubmissionError('invalid_field', `${label} must be a download link from github.com/${releaseRepo}/releases.`);
  }
  return url.toString();
}

export function parsePrice(value: unknown): number | null {
  if (value === null || value === undefined || value === '' || value === 0) return null;
  const amount = typeof value === 'number' ? value : Number(String(value).trim());
  if (!Number.isFinite(amount) || amount < 0.99 || amount > MAX_PRICE_USD) {
    throw new SubmissionError('invalid_field', `Price must be between $0.99 and $${MAX_PRICE_USD}, or free.`);
  }
  return Math.round(amount * 100) / 100;
}

export function parseSubmission(body: Record<string, unknown>, releaseRepo: string): AppSubmissionInput {
  const contactEmail = text(body.contactEmail, 'Contact email', LIMITS.email).toLowerCase();
  if (!EMAIL_RE.test(contactEmail)) throw new SubmissionError('invalid_field', 'Contact email is not a valid address.');
  const input: AppSubmissionInput = {
    appName: text(body.appName, 'App name', LIMITS.appName),
    description: text(body.description, 'Description', LIMITS.description, MIN_DESCRIPTION),
    priceUsd: body.free === true ? null : parsePrice(body.priceUsd),
    macDownloadUrl: checkDownloadUrl(body.macDownloadUrl, releaseRepo, 'macOS download link'),
    windowsDownloadUrl: checkDownloadUrl(body.windowsDownloadUrl, releaseRepo, 'Windows download link'),
    contactEmail,
  };
  if (!input.macDownloadUrl && !input.windowsDownloadUrl) {
    throw new SubmissionError('invalid_field', 'Add at least one installer download link.');
  }
  return input;
}

export function submissionsEndpoint(): string {
  return process.env.CORTEX_APP_SUBMISSIONS_URL
    || `${(process.env.SHOP_WEBSITE_URL || 'https://www.thisiscortex.com').replace(/\/$/, '')}/api/app-submissions`;
}

function readAll(): Record<string, AppSubmission> {
  const stored = readJsonFile<Record<string, AppSubmission> | null>(SUBMISSIONS_FILE, null);
  return stored && typeof stored === 'object' ? stored : {};
}

export function lastSubmission(targetId: string): AppSubmission | null {
  return readAll()[targetId] || null;
}

function statusEndpoint(id: string): string {
  return `${submissionsEndpoint()}?id=${encodeURIComponent(id)}`;
}

/** Re-reads the review status the team set in the sheet, at most once a minute
 *  unless forced. A failed read keeps the last known status. */
export async function refreshSubmission(targetId: string, { force = false } = {}): Promise<AppSubmission | null> {
  const current = lastSubmission(targetId);
  if (!current) return null;
  if (!force && current.checkedAt && Date.now() - current.checkedAt < STATUS_REFRESH_MS) return current;
  try {
    const response = await fetch(statusEndpoint(current.id), {
      signal: AbortSignal.timeout(HOSTED_TIMEOUT_MS),
      cache: 'no-store',
    });
    const data = await response.json().catch(() => null) as { ok?: boolean; status?: unknown; notes?: unknown } | null;
    if (!response.ok || !data?.ok) {
      console.warn(JSON.stringify({ event: 'builder.submission.status_unavailable', status: response.status }));
      return current;
    }
    const status = REVIEW_STATUSES.includes(data.status as ReviewStatus) ? data.status as ReviewStatus : 'pending';
    const updated: AppSubmission = {
      ...current,
      status,
      reviewNotes: typeof data.notes === 'string' ? data.notes.slice(0, 1_000) : '',
      checkedAt: Date.now(),
    };
    // Re-read: a submit may have replaced the record while this was in flight.
    if (lastSubmission(targetId)?.id !== current.id) return lastSubmission(targetId);
    writePrivateJson(SUBMISSIONS_FILE, { ...readAll(), [targetId]: updated });
    if (status !== current.status) {
      console.info(JSON.stringify({ event: 'builder.submission.status_changed', targetId, id: current.id, from: current.status, to: status }));
    }
    return updated;
  } catch (error) {
    console.warn(JSON.stringify({ event: 'builder.submission.status_unreachable', message: (error as Error)?.message }));
    return current;
  }
}

const HOSTED_ERRORS: Record<string, string> = {
  rate_limited: 'Too many submissions in a short time. Wait a minute and try again.',
  server_misconfigured: 'Submissions are temporarily unavailable. Try again later.',
  sheet_unreachable: 'The submission could not be saved right now. Try again in a moment.',
};

/** Sends the submission for the target's last published release. */
export async function submitApp(targetId: string, body: Record<string, unknown>, store?: StoreSubmissionFields): Promise<AppSubmission> {
  const record = targetRecord(targetId);
  const published = record.lastPublished;
  if (!published) throw new SubmissionError('not_published', 'Publish a release before submitting it.');
  const input = parseSubmission(body, published.repo);
  const githubLogin = builderState().auth?.user?.login || null;
  // "Edit and resubmit": the hosted sheet marks the earlier row canceled.
  const replacesId = lastSubmission(targetId)?.id || null;

  let response: Response;
  try {
    response = await fetch(submissionsEndpoint(), {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        ...input,
        ...(store ? { store } : {}),
        releaseRepo: published.repo,
        tag: published.tag,
        targetId,
        githubLogin,
        cortexVersion: buildVersion.tag || 'dev',
        replacesId,
      }),
      signal: AbortSignal.timeout(HOSTED_TIMEOUT_MS),
      cache: 'no-store',
    });
  } catch (error) {
    console.error(JSON.stringify({ event: 'builder.submission.unreachable', message: (error as Error)?.message }));
    throw new SubmissionError('unreachable', 'Could not reach thisiscortex.com. Check the connection and try again.', 502);
  }
  const data = await response.json().catch(() => null) as { ok?: boolean; id?: string; error?: string; message?: string } | null;
  if (!response.ok || !data?.ok || typeof data.id !== 'string') {
    const code = data?.error || `http_${response.status}`;
    console.error(JSON.stringify({ event: 'builder.submission.rejected', status: response.status, code }));
    throw new SubmissionError(code, HOSTED_ERRORS[code] || data?.message || 'The submission was not accepted.', 502);
  }

  const submission: AppSubmission = {
    ...input,
    ...(store ? { store } : {}),
    id: data.id,
    status: 'pending',
    reviewNotes: '',
    checkedAt: Date.now(),
    submittedAt: Date.now(),
    targetId,
    releaseRepo: published.repo,
    tag: published.tag,
  };
  writePrivateJson(SUBMISSIONS_FILE, { ...readAll(), [targetId]: submission });
  console.info(JSON.stringify({ event: 'builder.submission.sent', targetId, id: submission.id, tag: submission.tag, replacesId }));
  return submission;
}
