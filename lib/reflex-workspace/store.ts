import fs from 'node:fs';
import { REFLEX_WORKSPACES_FILE } from '@/lib/paths';
import { writePrivateStateFileInSharedDirectory } from '@/lib/private-state';
import {
  REFLEX_ROLES,
  REFLEX_WORKSPACE_PROVIDERS,
  type ReflexRole,
  type ReflexSessionRef,
  type ReflexWorkspaceProvider,
} from './roles';

/**
 * Cortex display state for Reflex workspaces: which sessions form one, and
 * which role each plays. Nothing is written into provider transcripts.
 */

const SCHEMA_VERSION = 1;
const MAX_WORKSPACES = 50;
const ID_PATTERN = /^[A-Za-z0-9._:-]{1,128}$/;

export interface ReflexWorkspaceRecord {
  readonly id: string;
  readonly name: string;
  readonly provider: ReflexWorkspaceProvider;
  readonly cwd: string;
  readonly slug: string;
  readonly createdAt: string;
  readonly sessions: Record<ReflexRole, ReflexSessionRef>;
}

interface Store {
  schemaVersion: typeof SCHEMA_VERSION;
  workspaces: ReflexWorkspaceRecord[];
}

/** One session's place in a workspace, as the sidebar needs it. */
export interface ReflexRoleEntry {
  readonly provider: ReflexWorkspaceProvider;
  readonly sessionId: string;
  readonly role: ReflexRole;
  readonly workspaceId: string;
  readonly workspaceName: string;
}

function validRef(value: unknown): value is ReflexSessionRef {
  const ref = value as ReflexSessionRef | null;
  return !!ref && typeof ref.sessionId === 'string' && ID_PATTERN.test(ref.sessionId)
    && typeof ref.slug === 'string' && ref.slug.length > 0 && ref.slug.length <= 8 * 1024;
}

function validRecord(value: unknown): value is ReflexWorkspaceRecord {
  const record = value as ReflexWorkspaceRecord | null;
  return !!record && typeof record.id === 'string' && ID_PATTERN.test(record.id)
    && typeof record.name === 'string' && record.name.length > 0
    && (REFLEX_WORKSPACE_PROVIDERS as readonly string[]).includes(record.provider)
    && typeof record.cwd === 'string' && typeof record.slug === 'string'
    && typeof record.createdAt === 'string'
    && !!record.sessions && REFLEX_ROLES.every((role) => validRef(record.sessions[role]));
}

function readStore(filePath: string): Store {
  try {
    const parsed = JSON.parse(fs.readFileSync(filePath, 'utf8')) as Partial<Store>;
    if (parsed.schemaVersion !== SCHEMA_VERSION || !Array.isArray(parsed.workspaces)) return { schemaVersion: SCHEMA_VERSION, workspaces: [] };
    return { schemaVersion: SCHEMA_VERSION, workspaces: parsed.workspaces.filter(validRecord) };
  } catch {
    // Missing or corrupt state is an empty list.
    return { schemaVersion: SCHEMA_VERSION, workspaces: [] };
  }
}

export function readReflexWorkspaces(filePath = REFLEX_WORKSPACES_FILE): ReflexWorkspaceRecord[] {
  return readStore(filePath).workspaces;
}

export function findReflexWorkspaceByName(name: string, filePath = REFLEX_WORKSPACES_FILE): ReflexWorkspaceRecord | undefined {
  const key = name.toLowerCase();
  return readStore(filePath).workspaces.find((workspace) => workspace.name.toLowerCase() === key);
}

export function addReflexWorkspace(record: ReflexWorkspaceRecord, filePath = REFLEX_WORKSPACES_FILE): void {
  const store = readStore(filePath);
  if (store.workspaces.length >= MAX_WORKSPACES) throw new Error(`At most ${MAX_WORKSPACES} Reflex workspaces are kept.`);
  store.workspaces.push(record);
  writePrivateStateFileInSharedDirectory(filePath, `${JSON.stringify(store, null, 2)}\n`);
}

export function reflexRoleEntries(workspaces: readonly ReflexWorkspaceRecord[]): ReflexRoleEntry[] {
  return workspaces.flatMap((workspace) => REFLEX_ROLES.map((role) => ({
    provider: workspace.provider,
    sessionId: workspace.sessions[role].sessionId,
    role,
    workspaceId: workspace.id,
    workspaceName: workspace.name,
  })));
}
