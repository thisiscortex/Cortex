import { CodexRealtimeClient } from '../../lib/voice/codex-realtime-client';
import { CinematicFilter } from '../../lib/voice/cinematic-filter';
(globalThis as any).voiceProbe = { CodexRealtimeClient, CinematicFilter };
