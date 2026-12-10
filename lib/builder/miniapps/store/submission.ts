// Sends a mini app's App Store submission: the listing the builder wrote plus
// the release a passing Store preflight verified. The team pins that exact
// version in the signed registry, so every new version is submitted again.

import { SubmissionError, refreshSubmission, submitApp, type AppSubmission } from '../../app-submission';
import { releaseAssetUrl } from '../../core';
import { miniAppKitIdentity } from '../kit';
import { miniAppContext } from '../sync';
import { STORE_LIMITS, STORE_MIN_DESCRIPTION } from './limits';
import { savedStorePreflight, type StorePreflight } from './preflight';

function line(value: unknown, field: string, max: number, min = 1): string {
  const out = typeof value === 'string' ? value.trim().replace(/\s+/g, ' ') : '';
  if (out.length < min) throw new SubmissionError('invalid_field', min > 1 ? `${field} needs at least ${min} characters.` : `${field} is required.`);
  if (out.length > max) throw new SubmissionError('invalid_field', `${field} is too long (at most ${max} characters).`);
  return out;
}

export interface MiniAppStoreState {
  published: { repo: string; tag: string } | null;
  appName: string;
  preflight: StorePreflight | null;
  submission: AppSubmission | null;
}

export async function miniAppStoreState(key: unknown, { force = false } = {}): Promise<MiniAppStoreState> {
  const context = miniAppContext(key);
  const published = context.record.lastPublished;
  return {
    published: published ? { repo: published.repo, tag: published.tag } : null,
    appName: miniAppKitIdentity(context.kit).productName,
    preflight: savedStorePreflight(context),
    submission: await refreshSubmission(context.targetId, { force }),
  };
}

export async function submitMiniAppStore(key: unknown, body: Record<string, unknown>): Promise<AppSubmission> {
  const context = miniAppContext(key);
  const preflight = savedStorePreflight(context);
  const release = preflight?.ok ? preflight.release : null;
  if (!release) throw new SubmissionError('preflight_required', 'Run the Store preflight for the latest release and fix what it reports first.');
  const published = context.record.lastPublished!;
  const description = line(body.description, 'Description', STORE_LIMITS.description, STORE_MIN_DESCRIPTION);
  const listing = {
    tagline: line(body.tagline, 'Tagline', STORE_LIMITS.tagline),
    shortDescription: line(body.shortDescription, 'Short description', STORE_LIMITS.shortDescription),
    category: line(body.category, 'Category', STORE_LIMITS.category),
  };
  const arch = release.platforms.includes('darwin-arm64') ? 'arm64' : 'x64';
  return submitApp(context.targetId, {
    appName: miniAppKitIdentity(context.kit).productName,
    description,
    free: body.free,
    priceUsd: body.priceUsd,
    contactEmail: body.contactEmail,
    macDownloadUrl: releaseAssetUrl(published.repo, published.tag, `${context.slug}-${release.version}-mac-${arch}.dmg`),
    windowsDownloadUrl: null,
  }, {
    ...listing,
    appId: release.id,
    version: release.version,
    releaseUrl: releaseAssetUrl(published.repo, published.tag, `${release.id}-${release.version}.release.json`),
    packageSha256: release.archive.sha256,
    manifestSha256: release.manifestSha256,
    signing: release.signing,
    teamId: release.teamId,
    platforms: release.platforms.join(','),
    minCortexApi: release.minCortexApi,
  });
}
