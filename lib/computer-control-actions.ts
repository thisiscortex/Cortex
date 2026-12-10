import { execFile } from 'child_process';
import { promisify } from 'util';

const execFileAsync = promisify(execFile);

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, Math.max(0, Number(ms) || 0)));

function nut() {
  const req = eval('require') as (id: string) => any;
  const mod = req('@nut-tree-fork/nut-js');
  mod.mouse.config.autoDelayMs = 2;
  mod.keyboard.config.autoDelayMs = 2;
  return mod;
}

function buttonName(value: unknown): 'left' | 'right' | 'middle' {
  const name = String(value || 'left').toLowerCase();
  if (name === 'left' || name === 'right' || name === 'middle') return name;
  throw new Error(`Unknown mouse button: "${value}"`);
}

function clickCount(value: unknown): number {
  return Math.max(1, Math.min(5, Math.round(Number(value ?? 1) || 1)));
}

function delayMs(value: unknown, fallback: number, max = 10_000): number {
  return Math.max(0, Math.min(max, Number(value ?? fallback) || 0));
}

function stepsCount(value: unknown): number {
  return Math.max(2, Math.min(200, Math.round(Number(value ?? 20) || 20)));
}

function requireXYPair(args: any, xKey: string, yKey: string) {
  if ((typeof args[xKey] === 'number') !== (typeof args[yKey] === 'number')) {
    throw new Error(`${xKey} and ${yKey} must be provided together`);
  }
}

function keyMaps(Key: any) {
  const modifiers: Record<string, any> = {
    cmd: Key.LeftCmd,
    command: Key.LeftCmd,
    meta: Key.LeftCmd,
    win: Key.LeftWin,
    windows: Key.LeftWin,
    super: Key.LeftSuper,
    ctrl: Key.LeftControl,
    control: Key.LeftControl,
    alt: Key.LeftAlt,
    option: Key.LeftAlt,
    shift: Key.LeftShift,
  };
  const keys: Record<string, any> = {
    enter: Key.Enter,
    return: Key.Enter,
    tab: Key.Tab,
    escape: Key.Escape,
    esc: Key.Escape,
    space: Key.Space,
    backspace: Key.Backspace,
    delete: Key.Delete,
    up: Key.Up,
    down: Key.Down,
    left: Key.Left,
    right: Key.Right,
    home: Key.Home,
    end: Key.End,
    pageup: Key.PageUp,
    pagedown: Key.PageDown,
    insert: Key.Insert,
    printscreen: Key.Print,
    print: Key.Print,
    menu: Key.Menu,
    '`': Key.Grave,
    '-': Key.Minus,
    '=': Key.Equal,
    '[': Key.LeftBracket,
    ']': Key.RightBracket,
    '\\': Key.Backslash,
    ';': Key.Semicolon,
    "'": Key.Quote,
    ',': Key.Comma,
    '.': Key.Period,
    '/': Key.Slash,
  };
  for (let i = 1; i <= 12; i += 1) keys[`f${i}`] = Key[`F${i}`];
  for (const letter of 'abcdefghijklmnopqrstuvwxyz') keys[letter] = Key[letter.toUpperCase()];
  for (let i = 0; i <= 9; i += 1) keys[String(i)] = Key[`Num${i}`];
  return { modifiers, keys };
}

function resolveKeyToken(Key: any, token: string) {
  const t = String(token).trim().toLowerCase();
  const { modifiers, keys } = keyMaps(Key);
  if (t in modifiers) return modifiers[t];
  if (t in keys) return keys[t];
  return null;
}

async function pressCombo(keyboard: any, Key: any, spec: unknown) {
  const tokens = String(spec || '').split('+').map((t) => t.trim()).filter(Boolean);
  if (tokens.length === 0) throw new Error('Empty key spec');
  if (tokens.length === 1 && resolveKeyToken(Key, tokens[0]) === null) {
    await keyboard.type(tokens[0]);
    return;
  }
  const { modifiers } = keyMaps(Key);
  const modifierKeys: any[] = [];
  const keyKeys: any[] = [];
  for (const token of tokens) {
    const key = resolveKeyToken(Key, token);
    if (key === null) throw new Error(`Unknown key token: "${token}"`);
    if (String(token).trim().toLowerCase() in modifiers) modifierKeys.push(key);
    else keyKeys.push(key);
  }
  if (keyKeys.length === 0) {
    await keyboard.pressKey(...modifierKeys);
    await sleep(90);
    await keyboard.releaseKey(...modifierKeys.reverse());
    return;
  }
  if (keyKeys.length > 1) throw new Error(`Key combo must contain one non-modifier key: "${spec}"`);
  if (modifierKeys.length > 0) await keyboard.pressKey(...modifierKeys);
  try {
    await keyboard.pressKey(keyKeys[0]);
    await keyboard.releaseKey(keyKeys[0]);
  } finally {
    if (modifierKeys.length > 0) await keyboard.releaseKey(...modifierKeys.reverse());
  }
}

async function openApplication(name: unknown) {
  const appName = String(name || '').trim();
  if (!appName) throw new Error('Application name is required');
  if (process.platform === 'darwin') {
    await execFileAsync('open', ['-a', appName]);
    return;
  }
  if (process.platform === 'win32') {
    await execFileAsync('powershell.exe', [
      '-NoProfile',
      '-NonInteractive',
      '-Command',
      `Start-Process -FilePath '${appName.replace(/'/g, "''")}'`,
    ], { windowsHide: true });
    return;
  }
  await execFileAsync('xdg-open', [appName]);
}

export async function executeComputerControlAction(name: string, args: any = {}) {
  if (name === 'wait') {
    await sleep(delayMs(args.ms, 1000));
    return { content: [{ type: 'text', text: `Waited ${delayMs(args.ms, 1000)}ms` }] };
  }
  if (name === 'open_application') {
    await openApplication(args.name);
    return { content: [{ type: 'text', text: `Opened ${args.name}` }] };
  }

  const { mouse, keyboard, screen, Point, Button, Key } = nut();
  const buttons = { left: Button.LEFT, right: Button.RIGHT, middle: Button.MIDDLE };

  switch (name) {
    case 'get_screen_size': {
      const [width, height] = await Promise.all([screen.width(), screen.height()]);
      return { content: [{ type: 'text', text: JSON.stringify({ width, height, platform: process.platform }) }] };
    }
    case 'get_cursor_position': {
      const pos = await mouse.getPosition();
      return { content: [{ type: 'text', text: JSON.stringify({ x: pos.x, y: pos.y }) }] };
    }
    case 'move_mouse':
      await mouse.setPosition(new Point(args.x, args.y));
      return { content: [{ type: 'text', text: `Moved to (${args.x}, ${args.y})` }] };
    case 'click': {
      if (typeof args.x === 'number' && typeof args.y === 'number') await mouse.setPosition(new Point(args.x, args.y));
      const button = buttonName(args.button);
      const count = clickCount(args.count);
      for (let i = 0; i < count; i += 1) {
        await mouse.click(buttons[button]);
        if (i < count - 1) await sleep(70);
      }
      return { content: [{ type: 'text', text: `Clicked ${button}${count > 1 ? ` x${count}` : ''}` }] };
    }
    case 'double_click':
      if (typeof args.x === 'number' && typeof args.y === 'number') await mouse.setPosition(new Point(args.x, args.y));
      await mouse.doubleClick(Button.LEFT);
      return { content: [{ type: 'text', text: 'Double-clicked' }] };
    case 'drag': {
      requireXYPair(args, 'fromX', 'fromY');
      if (typeof args.fromX === 'number' && typeof args.fromY === 'number') await mouse.setPosition(new Point(args.fromX, args.fromY));
      const from = await mouse.getPosition();
      await mouse.pressButton(Button.LEFT);
      try {
        await sleep(120);
        const steps = stepsCount(args.steps);
        const duration = delayMs(args.durationMs, 500);
        for (let i = 1; i <= steps; i += 1) {
          await mouse.setPosition(new Point(
            Math.round(from.x + ((args.x - from.x) * i) / steps),
            Math.round(from.y + ((args.y - from.y) * i) / steps),
          ));
          await sleep(duration / steps);
        }
        await sleep(150);
      } finally {
        await mouse.releaseButton(Button.LEFT);
      }
      return { content: [{ type: 'text', text: `Dragged to (${args.x}, ${args.y})` }] };
    }
    case 'scroll': {
      if (typeof args.x === 'number' && typeof args.y === 'number') await mouse.setPosition(new Point(args.x, args.y));
      const amount = Math.abs(args.amount);
      if ((args.axis || 'vertical') === 'horizontal') {
        if (args.amount >= 0) await mouse.scrollRight(amount);
        else await mouse.scrollLeft(amount);
      } else if (args.amount >= 0) await mouse.scrollDown(amount);
      else await mouse.scrollUp(amount);
      return { content: [{ type: 'text', text: `Scrolled ${args.amount}` }] };
    }
    case 'type_text': {
      const text = String(args.text ?? '');
      const perCharDelay = delayMs(args.perCharDelayMs, 0, 2_000);
      if (perCharDelay > 0) {
        for (const ch of Array.from(text)) {
          await keyboard.type(ch);
          await sleep(perCharDelay);
        }
      } else {
        await keyboard.type(text);
      }
      return { content: [{ type: 'text', text: `Typed ${text.length} chars` }] };
    }
    case 'press_key':
      await pressCombo(keyboard, Key, args.key);
      return { content: [{ type: 'text', text: `Pressed ${args.key}` }] };
    case 'mouse_down': {
      const button = buttonName(args.button);
      if (typeof args.x === 'number' && typeof args.y === 'number') await mouse.setPosition(new Point(args.x, args.y));
      await mouse.pressButton(buttons[button]);
      return { content: [{ type: 'text', text: `Mouse ${button} down` }] };
    }
    case 'mouse_up': {
      const button = buttonName(args.button);
      if (typeof args.x === 'number' && typeof args.y === 'number') await mouse.setPosition(new Point(args.x, args.y));
      await mouse.releaseButton(buttons[button]);
      return { content: [{ type: 'text', text: `Mouse ${button} up` }] };
    }
    case 'hold_key': {
      const token = String(args.key || '').toLowerCase();
      const resolved = resolveKeyToken(Key, token);
      if (resolved === null) throw new Error(`Unknown key token for hold_key: "${args.key}"`);
      if (args.action === 'down') {
        await keyboard.pressKey(resolved);
        return { content: [{ type: 'text', text: `Held ${token}` }] };
      }
      if (args.action === 'up') {
        await keyboard.releaseKey(resolved);
        return { content: [{ type: 'text', text: `Released ${token}` }] };
      }
      throw new Error('hold_key action must be "down" or "up"');
    }
    default:
      throw new Error(`Unsupported computer-control action: ${name}`);
  }
}
