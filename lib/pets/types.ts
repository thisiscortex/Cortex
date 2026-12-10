import type { EngineKind } from '@/lib/engines/types';

export const PET_ACTIVITIES = ['idle', 'running', 'review', 'waiting', 'success', 'failed'] as const;
export type PetActivity = (typeof PET_ACTIVITIES)[number];

export const PET_SIZES = ['small', 'medium', 'large'] as const;
export type PetSize = (typeof PET_SIZES)[number];

export interface DesktopPetSettings {
  enabled: boolean;
  size: PetSize;
  followPointer: boolean;
}

export interface DesktopPetStatus {
  available: boolean;
  open: boolean;
  settings: DesktopPetSettings;
}

export interface DesktopPetActivityUpdate {
  activity: PetActivity;
  contextId?: string | null;
  outcome?: 'completed' | 'stopped' | null;
}

export interface DesktopPetMainBridge {
  status: () => Promise<DesktopPetStatus>;
  updateSettings: (patch: Partial<DesktopPetSettings>) => Promise<DesktopPetStatus>;
  resetPosition: () => Promise<DesktopPetStatus>;
  setActivity: (update: DesktopPetActivityUpdate) => Promise<DesktopPetStatus>;
  onChanged: (listener: (status: DesktopPetStatus) => void) => () => void;
}

export interface DesktopPetWindowState {
  activity: PetActivity;
  followPointer: boolean;
  size: PetSize;
  runningTasks: DesktopPetRunningTask[];
  spriteVersionNumber: 2;
  spritesheetUrl: string;
}

export type DesktopPetRunningState = 'starting' | 'running' | 'steering' | 'stopping';

export interface DesktopPetRunningTask {
  id: string;
  provider: EngineKind;
  label: string;
  state: DesktopPetRunningState;
  startedAt: number;
}

export interface DesktopPetCursorPoint {
  x: number;
  y: number;
  inside: boolean;
}

export interface DesktopPetWindowBridge {
  ready: () => Promise<DesktopPetWindowState>;
  setIgnoreMouse: (ignore: boolean) => Promise<boolean>;
  beginDrag: () => Promise<{ started: boolean }>;
  endDrag: () => Promise<{ moved: boolean }>;
  openMainWindow: () => Promise<{ opened: boolean }>;
  onState: (listener: (state: DesktopPetWindowState) => void) => () => void;
  onCursor: (listener: (point: DesktopPetCursorPoint) => void) => () => void;
}

export function isPetActivity(value: unknown): value is PetActivity {
  return typeof value === 'string' && (PET_ACTIVITIES as readonly string[]).includes(value);
}

export function isPetSize(value: unknown): value is PetSize {
  return typeof value === 'string' && (PET_SIZES as readonly string[]).includes(value);
}

export function getDesktopPetMainBridge(): DesktopPetMainBridge | null {
  if (typeof window === 'undefined') return null;
  return (window as unknown as { claudeSessions?: { pet?: DesktopPetMainBridge } }).claudeSessions?.pet ?? null;
}

export function getDesktopPetWindowBridge(): DesktopPetWindowBridge | null {
  if (typeof window === 'undefined') return null;
  return (window as unknown as { cortexPet?: DesktopPetWindowBridge }).cortexPet ?? null;
}
