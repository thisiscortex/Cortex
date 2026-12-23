/** One step of a Dive screen task, as the voice stage shows it. Client safe. */
export interface ScreenAction {
  kind: 'start' | 'move' | 'click' | 'type' | 'key' | 'scroll' | 'done' | 'failed';
  detail: string;
}

type Raw = Record<string, unknown>;

const clip = (value: unknown, max: number) => {
  const text = String(value ?? '').replace(/\s+/g, ' ').trim();
  return text.length > max ? `${text.slice(0, max - 1)}…` : text;
};
const axis = (value: unknown) => {
  const n = Number((value as Raw | null)?.absolute ?? value);
  return Number.isFinite(n) ? String(Math.round(n)) : '?';
};

/** Transcript entry to UI step. Shown on the user's own screen only, never spoken. */
export function screenActionFromEntry(entry: Raw): ScreenAction | null {
  if (entry.type === 'start') return { kind: 'start', detail: '' };
  if (entry.type === 'end') return { kind: entry.outcome === 'done' ? 'done' : 'failed', detail: clip(entry.report, 80) };
  if (entry.type !== 'command') return null;
  const command = (entry.command || {}) as Raw;
  const type = String(command.type || '');
  if (type === 'computer.move') return { kind: 'move', detail: `${axis(command.x)}, ${axis(command.y)}` };
  if (/click|drag/.test(type)) return { kind: 'click', detail: clip(command.button || type.replace('computer.', ''), 16) };
  if (type === 'computer.text') return { kind: 'type', detail: clip(command.text, 28) };
  if (type === 'computer.press' || type === 'computer.hold') return { kind: 'key', detail: clip(command.key || command.character, 16) };
  if (type === 'computer.hotkey') return { kind: 'key', detail: clip(command.name || command.key, 24) };
  if (type === 'computer.scroll') return { kind: 'scroll', detail: '' };
  return null;
}
