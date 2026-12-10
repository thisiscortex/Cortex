import { createHash, randomUUID } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { EngineKind } from '@/lib/engines/types';
import {
  SESSION_CATALOG_SCHEMA_VERSION,
  SESSION_CATALOG_SHARD_ROWS,
  type SessionCatalogCoverage,
  type SessionCatalogRow,
  type SessionCatalogSnapshot,
} from './types';

interface CatalogShardDescriptor {
  readonly file: string;
  readonly rows: number;
  readonly sha256: string;
}

interface CatalogManifest {
  readonly schemaVersion: typeof SESSION_CATALOG_SCHEMA_VERSION;
  readonly provider: EngineKind;
  readonly homeIdentity: string;
  readonly generation: string;
  readonly createdAt: number;
  readonly totalRows: number;
  readonly coverage: SessionCatalogCoverage;
  readonly shards: readonly CatalogShardDescriptor[];
  readonly codexPathPolicyVersion?: number;
}

interface CatalogPointer {
  readonly schemaVersion: typeof SESSION_CATALOG_SCHEMA_VERSION;
  readonly provider: EngineKind;
  readonly homeIdentity: string;
  readonly current: string;
  readonly previous: string | null;
}

const PROVIDERS = new Set<EngineKind>(['claude', 'codex', 'meta', 'local', 'antigravity', 'grok', 'kimi']);
const CODEX_CATALOG_PROVIDERS = new Set<EngineKind>(['codex', 'meta', 'local']);
const CODEX_PATH_POLICY_VERSION = 1;

function sha256(value: Buffer | string): string {
  return createHash('sha256').update(value).digest('hex');
}

function writeAtomicJson(filePath: string, value: unknown): void {
  fs.mkdirSync(path.dirname(filePath), { recursive: true, mode: 0o700 });
  const temporary = `${filePath}.tmp-${process.pid}-${randomUUID()}`;
  fs.writeFileSync(temporary, `${JSON.stringify(value)}\n`, { mode: 0o600 });
  fs.renameSync(temporary, filePath);
}

function validProvider(value: unknown): value is EngineKind {
  return typeof value === 'string' && PROVIDERS.has(value as EngineKind);
}

function validRow(value: unknown, provider: EngineKind, homeIdentity: string): value is SessionCatalogRow {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const row = value as Record<string, unknown>;
  const allowed = new Set(['provider', 'homeIdentity', 'slug', 'projectLabel', 'derivedProjectLabel', 'sessionId', 'title', 'derivedTitle', 'updatedAt', 'contactName']);
  return Object.keys(row).every((key) => allowed.has(key))
    && Object.keys(row).length === 7
      + (row.derivedProjectLabel === undefined ? 0 : 1)
      + (row.derivedTitle === undefined ? 0 : 1)
      + (row.contactName === undefined ? 0 : 1)
    && row.provider === provider && row.homeIdentity === homeIdentity
    && [row.slug, row.projectLabel, row.sessionId, row.title].every((entry) => typeof entry === 'string' && entry.length > 0 && entry.length <= 8_192)
    && (row.derivedProjectLabel === undefined || typeof row.derivedProjectLabel === 'string' && row.derivedProjectLabel.length > 0 && row.derivedProjectLabel.length <= 8_192)
    && (row.derivedTitle === undefined || typeof row.derivedTitle === 'string' && row.derivedTitle.length > 0 && row.derivedTitle.length <= 8_192)
    && typeof row.updatedAt === 'number' && Number.isFinite(row.updatedAt) && row.updatedAt >= 0
    && (row.contactName === undefined || typeof row.contactName === 'string' && row.contactName.length > 0 && row.contactName.length <= 8_192);
}

export class SessionCatalogStore {
  constructor(private readonly stateRoot: string) {}

  private scopeDir(provider: EngineKind, homeIdentity: string): string {
    const scope = sha256(`${provider}\0${homeIdentity}`);
    return path.join(this.stateRoot, '.cortex-run', 'session-index', `${provider}-${scope}`);
  }

  private pointerPath(provider: EngineKind, homeIdentity: string): string {
    return path.join(this.scopeDir(provider, homeIdentity), 'current.json');
  }

  read(provider: EngineKind, homeIdentity: string): SessionCatalogSnapshot | null {
    let pointer: CatalogPointer;
    try {
      pointer = JSON.parse(fs.readFileSync(this.pointerPath(provider, homeIdentity), 'utf8')) as CatalogPointer;
    } catch {
      return null;
    }
    if (pointer.schemaVersion !== SESSION_CATALOG_SCHEMA_VERSION || pointer.provider !== provider || pointer.homeIdentity !== homeIdentity
      || typeof pointer.current !== 'string' || (pointer.previous !== null && typeof pointer.previous !== 'string')) return null;
    for (const generation of [pointer.current, pointer.previous]) {
      if (!generation) continue;
      try {
        return this.readGeneration(provider, homeIdentity, generation);
      } catch {
        // The previous complete generation remains a recovery source.
      }
    }
    return null;
  }

  write(input: {
    readonly provider: EngineKind;
    readonly homeIdentity: string;
    readonly rows: readonly SessionCatalogRow[];
    readonly coverage: SessionCatalogCoverage;
    readonly now?: number;
    readonly beforePublish?: () => void;
  }): SessionCatalogSnapshot {
    if (!validProvider(input.provider) || !input.homeIdentity || input.rows.some((row) => !validRow(row, input.provider, input.homeIdentity))) {
      throw new Error('The session catalog snapshot is invalid.');
    }
    const previousSnapshot = this.read(input.provider, input.homeIdentity);
    const createdAt = input.now ?? Date.now();
    const generation = `g-${createdAt}-${randomUUID()}`;
    const scopeDir = this.scopeDir(input.provider, input.homeIdentity);
    const generationDir = path.join(scopeDir, generation);
    fs.mkdirSync(generationDir, { recursive: true, mode: 0o700 });
    const shards: CatalogShardDescriptor[] = [];
    for (let offset = 0, index = 0; offset < input.rows.length; offset += SESSION_CATALOG_SHARD_ROWS, index += 1) {
      const rows = input.rows.slice(offset, offset + SESSION_CATALOG_SHARD_ROWS);
      const body = Buffer.from(`${JSON.stringify(rows)}\n`, 'utf8');
      const file = `shard-${String(index).padStart(5, '0')}.json`;
      fs.writeFileSync(path.join(generationDir, file), body, { mode: 0o600 });
      shards.push({ file, rows: rows.length, sha256: sha256(body) });
    }
    const manifest: CatalogManifest = {
      schemaVersion: SESSION_CATALOG_SCHEMA_VERSION,
      provider: input.provider,
      homeIdentity: input.homeIdentity,
      generation,
      createdAt,
      totalRows: input.rows.length,
      coverage: input.coverage,
      shards,
      ...(CODEX_CATALOG_PROVIDERS.has(input.provider) ? { codexPathPolicyVersion: CODEX_PATH_POLICY_VERSION } : {}),
    };
    writeAtomicJson(path.join(generationDir, 'manifest.json'), manifest);
    input.beforePublish?.();
    const pointer: CatalogPointer = {
      schemaVersion: SESSION_CATALOG_SCHEMA_VERSION,
      provider: input.provider,
      homeIdentity: input.homeIdentity,
      current: generation,
      previous: previousSnapshot?.generation ?? null,
    };
    writeAtomicJson(this.pointerPath(input.provider, input.homeIdentity), pointer);
    this.prune(scopeDir, new Set([pointer.current, ...(pointer.previous ? [pointer.previous] : [])]));
    return { ...manifest, rows: [...input.rows] };
  }

  private readPointer(provider: EngineKind, homeIdentity: string): CatalogPointer | null {
    try {
      const value = JSON.parse(fs.readFileSync(this.pointerPath(provider, homeIdentity), 'utf8')) as CatalogPointer;
      return value.schemaVersion === SESSION_CATALOG_SCHEMA_VERSION && value.provider === provider && value.homeIdentity === homeIdentity ? value : null;
    } catch {
      return null;
    }
  }

  private readGeneration(provider: EngineKind, homeIdentity: string, generation: string): SessionCatalogSnapshot {
    if (!/^g-[A-Za-z0-9-]+$/.test(generation)) throw new Error('Invalid session catalog generation.');
    const generationDir = path.join(this.scopeDir(provider, homeIdentity), generation);
    const manifest = JSON.parse(fs.readFileSync(path.join(generationDir, 'manifest.json'), 'utf8')) as CatalogManifest;
    // Re-scan old metadata before it reaches the renderer: persisted slugs may
    // encode a Windows verbatim prefix or an ungrouped Codex chat directory.
    if (CODEX_CATALOG_PROVIDERS.has(provider) && manifest.codexPathPolicyVersion !== CODEX_PATH_POLICY_VERSION) {
      throw new Error('The session catalog path policy is stale.');
    }
    if (manifest.schemaVersion !== SESSION_CATALOG_SCHEMA_VERSION || manifest.provider !== provider || manifest.homeIdentity !== homeIdentity
      || manifest.generation !== generation || !Number.isSafeInteger(manifest.totalRows) || manifest.totalRows < 0
      || !Array.isArray(manifest.shards)) throw new Error('Invalid session catalog manifest.');
    const rows: SessionCatalogRow[] = [];
    for (const shard of manifest.shards) {
      if (!/^shard-\d{5}\.json$/.test(shard.file) || !Number.isSafeInteger(shard.rows) || shard.rows < 1 || shard.rows > SESSION_CATALOG_SHARD_ROWS
        || !/^[a-f0-9]{64}$/.test(shard.sha256)) throw new Error('Invalid session catalog shard descriptor.');
      const body = fs.readFileSync(path.join(generationDir, shard.file));
      if (sha256(body) !== shard.sha256) throw new Error('Session catalog shard digest mismatch.');
      const parsed = JSON.parse(body.toString('utf8')) as unknown;
      if (!Array.isArray(parsed) || parsed.length !== shard.rows || parsed.some((row) => !validRow(row, provider, homeIdentity))) {
        throw new Error('Invalid session catalog shard.');
      }
      rows.push(...parsed);
    }
    if (rows.length !== manifest.totalRows) throw new Error('Session catalog row count mismatch.');
    return { ...manifest, rows };
  }

  private prune(scopeDir: string, retained: ReadonlySet<string>): void {
    let entries: string[];
    try { entries = fs.readdirSync(scopeDir); } catch { return; }
    for (const entry of entries) {
      if (!entry.startsWith('g-') || retained.has(entry)) continue;
      const target = path.join(scopeDir, entry);
      try {
        const stat = fs.lstatSync(target);
        if (stat.isDirectory() && !stat.isSymbolicLink()) fs.rmSync(target, { recursive: true, force: true });
      } catch {
        // Cache pruning is best effort; the published generations remain valid.
      }
    }
  }
}
