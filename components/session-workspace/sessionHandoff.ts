import { ENGINE_KINDS, type EngineKind } from '@/lib/engines/types';

export interface SessionHandoffEvent {
  type: 'handoff';
  id: string;
  targetProvider: EngineKind;
  mode: 'fork' | 'continue';
  prompt: string;
  autoStart: boolean;
}

export function isSessionHandoffEvent(value: unknown): value is SessionHandoffEvent {
  const event = value && typeof value === 'object' ? value as Record<string, unknown> : null;
  return !!event && event.type === 'handoff' && typeof event.id === 'string' && !!event.id
    && ENGINE_KINDS.includes(event.targetProvider as EngineKind)
    && (event.mode === 'fork' || event.mode === 'continue')
    && typeof event.prompt === 'string' && event.prompt.length <= 4000
    && typeof event.autoStart === 'boolean';
}
