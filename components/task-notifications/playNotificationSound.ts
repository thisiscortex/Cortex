import type { TaskNotificationPreferences } from './types';

const builtinNames = new Set(['chime', 'pulse', 'bell']);

function soundUrl(id: string): string {
  if (id.startsWith('builtin:')) {
    const name = id.slice('builtin:'.length);
    if (!builtinNames.has(name)) throw new Error('Unknown notification sound.');
    return `/sounds/${name}.wav`;
  }
  const custom = id.match(/^custom:([a-f0-9]{32})$/);
  if (custom) return `cortex-notification-sound://sound/${custom[1]}`;
  throw new Error('Unknown notification sound.');
}

async function play(sound: TaskNotificationPreferences['sound']): Promise<void> {
  if (sound.id === 'none' || sound.volume <= 0) return;
  const audio = new Audio(soundUrl(sound.id));
  audio.volume = Math.max(0, Math.min(1, sound.volume));
  await audio.play();
}

export async function playNotificationSound(sound: TaskNotificationPreferences['sound']): Promise<void> {
  try {
    await play(sound);
  } catch {
    if (sound.id !== 'builtin:chime') {
      try { await play({ id: 'builtin:chime', volume: sound.volume }); } catch { /* Best effort only. */ }
    }
  }
}
