import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import { normalizeSessionCwd, sessionCwdKey } from './path';

interface ProtoField { id: number; bytes?: Buffer }

/** Length-delimited protobuf decoding; never scrape printable text across field tags. */
function fields(buffer: Buffer): ProtoField[] | null {
  let position = 0;
  const out: ProtoField[] = [];
  const varint = () => {
    let value = 0;
    let multiplier = 1;
    for (let count = 0; count < 10 && position < buffer.length; count++) {
      const byte = buffer[position++];
      value += (byte & 127) * multiplier;
      if (!(byte & 128)) return value;
      multiplier *= 128;
    }
    throw new Error('Invalid protobuf varint.');
  };
  try {
    while (position < buffer.length) {
      const tag = varint();
      if (!Number.isSafeInteger(tag) || tag < 8) return null;
      const id = Math.floor(tag / 8);
      const wire = tag % 8;
      if (wire === 0) varint();
      else if (wire === 1 || wire === 5) position += wire === 1 ? 8 : 4;
      else if (wire === 2) {
        const size = varint();
        if (!Number.isSafeInteger(size) || position + size > buffer.length) return null;
        out.push({ id, bytes: buffer.subarray(position, position + size) });
        position += size;
      } else return null;
      if (position > buffer.length) return null;
    }
    return out;
  } catch { return null; }
}

export function workspaceUriCwd(uri: string, platform: NodeJS.Platform = process.platform): string | null {
  try {
    const url = new URL(uri);
    if (url.protocol !== 'file:' || url.search || url.hash) return null;
    const pathname = decodeURIComponent(url.pathname);
    if (platform === 'win32') {
      if (url.hostname && url.hostname !== 'localhost') return normalizeSessionCwd(`\\\\${url.hostname}${pathname.replace(/\//g, '\\')}`, platform);
      return /^\/[a-z]:\//i.test(pathname) ? normalizeSessionCwd(pathname.slice(1), platform) : null;
    }
    return !url.hostname || url.hostname === 'localhost' ? normalizeSessionCwd(pathname, platform) : null;
  } catch { return null; }
}

/** Current metadata layout: field 7 is the current URI; 1.1 lists workspace URIs. */
export function trajectoryMetadataCwd(buffer: Buffer, platform: NodeJS.Platform = process.platform): string | null {
  const metadata = fields(buffer);
  if (!metadata) return null;
  const decode = (value?: Buffer) => {
    try { return value ? new TextDecoder('utf-8', { fatal: true }).decode(value) : ''; } catch { return ''; }
  };
  const current = metadata.filter(field => field.id === 7).at(-1);
  const cwd = workspaceUriCwd(decode(current?.bytes), platform);
  if (cwd) return cwd;
  const roots = new Map<string, string>();
  for (const workspace of metadata.filter(field => field.id === 1)) {
    for (const uri of (workspace.bytes ? fields(workspace.bytes) : null) || []) {
      if (uri.id !== 1) continue;
      const root = workspaceUriCwd(decode(uri.bytes), platform);
      if (root) roots.set(sessionCwdKey(root, platform), root);
    }
  }
  return roots.size === 1 ? [...roots.values()][0] : null;
}

const cache = new Map<string, { signature: string; cwd: string | null }>();
const SQL = 'select hex(data) as workspace_hex from trajectory_metadata_blob order by id desc';
const execRuntimeFileSync = process.getBuiltinModule('node:child_process').execFileSync;
let DatabaseSync: any | undefined;
let databaseReadOnlyOption = 'readOnly';

function loadDatabaseSync(): any {
  if (DatabaseSync !== undefined) return DatabaseSync;
  const bunRuntime = Boolean((process.versions as { bun?: string }).bun);
  if (bunRuntime) {
    try {
      // Bun can resolve `node:sqlite`, but its native read-only contract uses
      // `bun:sqlite` plus the lower-case `readonly` option.
      const getBuiltinModule = (process as unknown as {
        getBuiltinModule?: (id: string) => { Database?: any } | undefined;
      }).getBuiltinModule;
      DatabaseSync = getBuiltinModule?.('bun:' + 'sqlite')?.Database;
      if (!DatabaseSync) throw new Error('bun:sqlite is unavailable.');
      databaseReadOnlyOption = 'readonly';
      return DatabaseSync;
    } catch { /* Fall through to the Node-compatible adapter. */ }
  }
  try { DatabaseSync = (eval('require') as typeof require)('node:' + 'sqlite').DatabaseSync; }
  catch { DatabaseSync = null; }
  return DatabaseSync;
}

function workspaceRowsWithNode(file: string): Array<{ workspace_hex: string }> | null {
  const source = "const{DatabaseSync}=require('node:sqlite');const d=new DatabaseSync(process.argv[1],{readOnly:true});try{process.stdout.write(JSON.stringify(d.prepare(process.argv[2]).all()))}finally{d.close()}";
  try {
    const rows = JSON.parse(execRuntimeFileSync('node', ['-e', source, file, SQL], {
      encoding: 'utf8', maxBuffer: 8 * 1024 * 1024, timeout: 10_000, stdio: ['ignore', 'pipe', 'ignore'],
    }) || '[]');
    return Array.isArray(rows) ? rows : null;
  } catch { return null; }
}

function workspaceRows(file: string): Array<{ workspace_hex: string }> | null {
  try {
    return JSON.parse(execFileSync('sqlite3', ['-readonly', '-json', file, SQL], {
      encoding: 'utf8', maxBuffer: 8 * 1024 * 1024, timeout: 10_000, stdio: ['ignore', 'pipe', 'ignore'],
    }));
  } catch {
    if (!loadDatabaseSync()) return workspaceRowsWithNode(file);
    let db: any;
    try { db = new DatabaseSync(file, { [databaseReadOnlyOption]: true }); return db.prepare(SQL).all(); }
    catch { return workspaceRowsWithNode(file); }
    finally { try { db?.close(); } catch { /* Read-only handle cleanup. */ } }
  }
}

/** Reads only trajectory workspace metadata, never prompts, tools or transcript steps. */
export function antigravityDatabaseCwd(file: string): string | null {
  if (!file.endsWith('.db')) return null;
  try {
    const stat = fs.lstatSync(file);
    if (!stat.isFile() || stat.isSymbolicLink()) return null;
    let wal = '';
    try { const s = fs.statSync(`${file}-wal`); wal = `${s.size}:${s.mtimeMs}:${s.ctimeMs}`; } catch { /* No WAL. */ }
    const signature = `${stat.dev}:${stat.ino}:${stat.size}:${stat.mtimeMs}:${stat.ctimeMs}:${wal}`;
    const existing = cache.get(file);
    if (existing?.signature === signature) return existing.cwd;
    const rows = workspaceRows(file);
    let cwd: string | null = null;
    for (const row of Array.isArray(rows) ? rows : []) {
      if (typeof row.workspace_hex !== 'string') continue;
      cwd = trajectoryMetadataCwd(Buffer.from(row.workspace_hex, 'hex'));
      if (cwd) break;
    }
    if (cache.size >= 512) cache.delete(cache.keys().next().value!);
    cache.set(file, { signature, cwd });
    return cwd;
  } catch { return null; }
}
