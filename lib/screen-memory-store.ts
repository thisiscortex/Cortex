import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

// Screen memory store (PLAN.md step 7, opendesk shape, MIT).
// A local SQLite index of on-screen text plus encrypted thumbnails: recall
// without control. Secrets are redacted before storage, thumbnails are
// AES-256-GCM sealed with a machine-local key file (0600). A future pass
// can move the key into the OS keychain; the seal/unseal boundary stays.

export interface ScreenFrame {
  app: string;
  windowTitle?: string;
  text: string;
  thumbnail?: Uint8Array;
  capturedAt?: number;
}

export interface ScreenMemoryQuery {
  text?: string;
  app?: string;
  since?: number;
  limit?: number;
}

const SECRET_PATTERNS: RegExp[] = [
  /(password|passwd|pwd|secret|api[_-]?key|access[_-]?token|auth[_-]?token)\s*[:=]\s*\S+/gi,
  /\bsk-[A-Za-z0-9_-]{8,}\b/g,
  /\bxox[baprs]-[A-Za-z0-9-]{8,}\b/g,
  /\bghp_[A-Za-z0-9]{8,}\b/g,
  /\b\d{4}[- ]?\d{4}[- ]?\d{4}[- ]?\d{4}\b/g,
];

export function redactSecrets(text: string): string {
  let out = typeof text === 'string' ? text : '';
  for (const pattern of SECRET_PATTERNS) {
    pattern.lastIndex = 0;
    out = out.replace(pattern, '[redacted]');
  }
  return out;
}

type SqliteDatabase = {
  exec(sql: string): unknown;
  prepare(sql: string): {
    run(...params: unknown[]): unknown;
    all(...params: unknown[]): Record<string, unknown>[];
    get(...params: unknown[]): Record<string, unknown> | null;
  };
  close(): void;
};

function loadDatabase(): (new (path: string) => SqliteDatabase) | null {
  try {
    const getBuiltinModule = (process as unknown as {
      getBuiltinModule?: (id: string) => { Database?: unknown } | undefined;
    }).getBuiltinModule;
    const Database = getBuiltinModule?.('bun:' + 'sqlite')?.Database;
    if (typeof Database === 'function') return Database as new (path: string) => SqliteDatabase;
  } catch { /* unavailable outside bun */ }
  return null;
}

function loadKeyFile(dir: string): Buffer {
  const keyPath = path.join(dir, 'screen-memory.key');
  try {
    const existing = fs.readFileSync(keyPath);
    if (existing.length === 32) {
      fs.chmodSync(keyPath, 0o600);
      return existing;
    }
  } catch { /* generate below */ }
  const key = randomBytes(32);
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(keyPath, key, { mode: 0o600 });
  fs.chmodSync(keyPath, 0o600);
  return key;
}

function seal(key: Buffer, plaintext: Uint8Array): Buffer {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key, iv);
  const sealed = Buffer.concat([cipher.update(plaintext), cipher.final()]);
  return Buffer.concat([iv, cipher.getAuthTag(), sealed]);
}

function unseal(key: Buffer, sealed: Uint8Array): Buffer {
  const buf = Buffer.from(sealed);
  const iv = buf.subarray(0, 12);
  const tag = buf.subarray(12, 28);
  const decipher = createDecipheriv('aes-256-gcm', key, iv);
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(buf.subarray(28)), decipher.final()]);
}

const SCHEMA = `
CREATE TABLE IF NOT EXISTS frames (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  captured_at INTEGER NOT NULL,
  app TEXT NOT NULL,
  window_title TEXT NOT NULL DEFAULT '',
  text TEXT NOT NULL DEFAULT '',
  thumbnail BLOB
);
CREATE INDEX IF NOT EXISTS frames_captured_at ON frames (captured_at);
CREATE INDEX IF NOT EXISTS frames_app ON frames (app);
`;

export class ScreenMemoryStore {
  private constructor(
    private readonly db: SqliteDatabase,
    private readonly key: Buffer,
  ) {}

  static open(dir: string): ScreenMemoryStore {
    const Database = loadDatabase();
    if (!Database) throw new Error('screen memory needs the bun sqlite runtime.');
    fs.mkdirSync(dir, { recursive: true });
    const db = new Database(path.join(dir, 'screen-memory.sqlite'));
    db.exec(SCHEMA);
    return new ScreenMemoryStore(db, loadKeyFile(dir));
  }

  record(frame: ScreenFrame): number {
    const capturedAt = Number.isFinite(frame.capturedAt) ? Number(frame.capturedAt) : Date.now();
    const sealed = frame.thumbnail && frame.thumbnail.length > 0 ? seal(this.key, frame.thumbnail) : null;
    this.db
      .prepare('INSERT INTO frames (captured_at, app, window_title, text, thumbnail) VALUES (?, ?, ?, ?, ?)')
      .run(capturedAt, String(frame.app ?? ''), String(frame.windowTitle ?? ''), redactSecrets(frame.text ?? ''), sealed);
    const row = this.db.prepare('SELECT last_insert_rowid() AS id').get();
    return Number(row?.id ?? 0);
  }

  search(query: ScreenMemoryQuery = {}): { id: number; capturedAt: number; app: string; windowTitle: string; text: string }[] {
    const clauses: string[] = [];
    const params: unknown[] = [];
    if (typeof query.text === 'string' && query.text.trim()) {
      clauses.push('text LIKE ?');
      params.push(`%${query.text.trim()}%`);
    }
    if (typeof query.app === 'string' && query.app.trim()) {
      clauses.push('app = ?');
      params.push(query.app.trim());
    }
    if (Number.isFinite(query.since)) {
      clauses.push('captured_at >= ?');
      params.push(Number(query.since));
    }
    const limit = Number.isFinite(query.limit) ? Math.max(1, Math.min(200, Math.floor(Number(query.limit)))) : 50;
    const rows = this.db
      .prepare(
        `SELECT id, captured_at AS capturedAt, app, window_title AS windowTitle, text FROM frames` +
          (clauses.length > 0 ? ` WHERE ${clauses.join(' AND ')}` : '') +
          ` ORDER BY captured_at DESC LIMIT ${limit}`,
      )
      .all(...params);
    return rows.map((row) => ({
      id: Number(row.id),
      capturedAt: Number(row.capturedAt),
      app: String(row.app ?? ''),
      windowTitle: String(row.windowTitle ?? ''),
      text: String(row.text ?? ''),
    }));
  }

  thumbnail(id: number): Buffer | null {
    const row = this.db.prepare('SELECT thumbnail FROM frames WHERE id = ?').get(id);
    const sealed = row?.thumbnail;
    if (!sealed) return null;
    return unseal(this.key, sealed instanceof Uint8Array ? sealed : new Uint8Array(sealed as ArrayBuffer));
  }

  prune(olderThanMs: number, now = Date.now()): number {
    const result = this.db.prepare('DELETE FROM frames WHERE captured_at < ?').run(now - olderThanMs) as { changes?: unknown };
    return typeof result?.changes === 'bigint' ? Number(result.changes) : Number(result?.changes ?? 0);
  }

  close(): void {
    this.db.close();
  }
}
