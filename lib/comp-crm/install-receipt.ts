import crypto from 'crypto';
import { spawnSync } from 'child_process';
import fs from 'fs';
import path from 'path';
import {
  COMP_CRM_INSTALL_RECEIPT_FILE,
  COMP_CRM_OVERLAY_MANIFEST,
  COMP_CRM_POSTGRES_RUNTIME_DIR,
  COMP_CRM_SOURCE_DIR,
} from '@/lib/paths';
import { COMP_CRM_PRODUCT_ID } from '@/lib/appstore';
import { COMP_CRM_UPSTREAM_COMMIT, COMP_CRM_UPSTREAM_REPOSITORY } from './config';

interface ReceiptFile { path: string; sha256: string }
interface Receipt {
  version: 1;
  productId: string;
  repository: string;
  upstreamCommit: string;
  overlayManifestSha256: string;
  overlayFiles: ReceiptFile[];
  installedAt: string;
}

export interface CompCrmInstallationVerification { ok: boolean; reason: string }
export interface CompCrmInstallationPaths {
  receiptFile: string;
  overlayManifest: string;
  sourceDir: string;
  postgresRuntimeDir: string;
  productId: string;
  repository: string;
  upstreamCommit: string;
}

function sha256File(file: string): string {
  return crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
}

function safeRelative(value: unknown): string | null {
  if (typeof value !== 'string' || !value || path.isAbsolute(value) || value.includes('\0')) return null;
  const normalized = path.posix.normalize(value.replaceAll('\\', '/'));
  return normalized === '..' || normalized.startsWith('../') ? null : normalized;
}

export function verifyCompCrmInstallation(
  overrides: Partial<CompCrmInstallationPaths> = {},
  options: { checkSource?: boolean } = {},
): CompCrmInstallationVerification {
  const paths: CompCrmInstallationPaths = {
    receiptFile: COMP_CRM_INSTALL_RECEIPT_FILE,
    overlayManifest: COMP_CRM_OVERLAY_MANIFEST,
    sourceDir: COMP_CRM_SOURCE_DIR,
    postgresRuntimeDir: COMP_CRM_POSTGRES_RUNTIME_DIR,
    productId: COMP_CRM_PRODUCT_ID,
    repository: COMP_CRM_UPSTREAM_REPOSITORY,
    upstreamCommit: COMP_CRM_UPSTREAM_COMMIT,
    ...overrides,
  };
  try {
    const receipt = JSON.parse(fs.readFileSync(paths.receiptFile, 'utf8')) as Receipt;
    if (receipt.version !== 1 || receipt.productId !== paths.productId
      || receipt.repository !== paths.repository || receipt.upstreamCommit !== paths.upstreamCommit) {
      return { ok: false, reason: 'The CRM install receipt identity does not match this Cortex build.' };
    }
    if (!/^[a-f0-9]{64}$/.test(receipt.overlayManifestSha256)
      || sha256File(paths.overlayManifest) !== receipt.overlayManifestSha256) {
      return { ok: false, reason: 'The bundled CRM overlay changed since installation.' };
    }
    for (const marker of [
      path.join(paths.sourceDir, 'package.json'),
      path.join(paths.sourceDir, 'bun.lock'),
      path.join(paths.sourceDir, 'apps', 'app', '.next', 'BUILD_ID'),
      path.join(paths.sourceDir, 'apps', 'api', 'dist', 'main.js'),
      path.join(paths.sourceDir, 'apps', 'agent', '.output', 'server', 'index.mjs'),
      path.join(paths.postgresRuntimeDir, 'node_modules', 'embedded-postgres', 'dist', 'index.js'),
    ]) if (!fs.existsSync(marker)) return { ok: false, reason: `Managed CRM build marker is missing: ${path.basename(marker)}.` };
    if (options.checkSource === false) return { ok: true, reason: 'CRM receipt and runtime markers are present.' };
    const manifest = JSON.parse(fs.readFileSync(paths.overlayManifest, 'utf8')) as any;
    const expected = new Map<string, string>();
    for (const entry of Array.isArray(manifest.files) ? manifest.files : []) {
      const relative = safeRelative(entry?.path);
      const hash = entry?.outputSha256 || entry?.overlaySha256;
      if (!relative || !/^[a-f0-9]{64}$/.test(hash)) return { ok: false, reason: 'The bundled CRM overlay manifest is invalid.' };
      expected.set(relative, hash);
    }
    if (!Array.isArray(receipt.overlayFiles) || receipt.overlayFiles.length !== expected.size) {
      return { ok: false, reason: 'The CRM install receipt file set is incomplete.' };
    }
    const head = spawnSync('git', ['rev-parse', 'HEAD'], { cwd: paths.sourceDir, encoding: 'utf8', timeout: 10_000 });
    if (head.status !== 0 || head.stdout.trim() !== paths.upstreamCommit) {
      return { ok: false, reason: 'Managed CRM source is not at the pinned upstream commit.' };
    }
    const status = spawnSync('git', ['status', '--short', '--untracked-files=all'], {
      cwd: paths.sourceDir, encoding: 'utf8', timeout: 15_000,
    });
    const actualDiff = new Set((status.stdout || '').split(/\r?\n/).filter(Boolean).map((line) => line.slice(3).trim()));
    if (status.status !== 0 || actualDiff.size !== expected.size || [...actualDiff].some((file) => !expected.has(file))) {
      return { ok: false, reason: 'Managed CRM source has changes outside the exact Cortex overlay.' };
    }
    for (const item of receipt.overlayFiles) {
      const relative = safeRelative(item?.path);
      if (!relative || item.sha256 !== expected.get(relative)) return { ok: false, reason: 'The CRM install receipt hashes do not match the bundled overlay.' };
      const target = path.join(paths.sourceDir, relative);
      if (!fs.existsSync(target) || sha256File(target) !== item.sha256) return { ok: false, reason: `Managed CRM source drifted at ${relative}.` };
    }
    return { ok: true, reason: 'Pinned source, overlay hashes, build outputs, and native Postgres runtime are verified.' };
  } catch (cause) {
    return { ok: false, reason: cause instanceof Error ? cause.message : 'The CRM installation could not be verified.' };
  }
}
