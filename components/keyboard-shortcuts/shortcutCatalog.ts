/**
 * Every keyboard shortcut Cortex supports, for the Help → Keyboard Shortcuts
 * dialog. Handlers stay with their features; this is the one list describing
 * them. `bun run verify:keyboard-shortcuts` fails when an accelerator in
 * electron/main.js has no entry here or a label is missing from a locale.
 */

export type ShortcutPlatform = 'mac' | 'windows' | 'linux';

/** One key combination. `mod` is Cmd on macOS and Ctrl elsewhere. */
export type ShortcutCombo = readonly string[];

export interface ShortcutEntry {
  /** Label key in the `keyboardShortcuts` messages namespace. */
  id: string;
  /** Alternatives that do the same thing, rendered side by side. */
  combos: readonly ShortcutCombo[];
  /** Per-platform combos, for the roles whose keys differ by OS. */
  platformCombos?: Partial<Record<ShortcutPlatform, readonly ShortcutCombo[]>>;
  platforms?: readonly ShortcutPlatform[];
  /** Only listed when the main process reports Chat HUD enabled. */
  requiresChatHud?: boolean;
}

export interface ShortcutGroup {
  id: string;
  entries: readonly ShortcutEntry[];
}

export interface ShortcutContext {
  platform: ShortcutPlatform;
  chatHud: boolean;
}

export const SHORTCUT_GROUPS: readonly ShortcutGroup[] = [
  {
    id: 'groupGeneral',
    entries: [
      { id: 'newSession', combos: [['mod', 'N']] },
      { id: 'newFolder', combos: [['mod', 'shift', 'N']] },
      { id: 'settings', combos: [['mod', ',']] },
      { id: 'globalSearch', combos: [['mod', 'shift', 'F']] },
      { id: 'sideChat', combos: [['mod', 'shift', 'K']] },
      { id: 'contextMenu', combos: [['shift', 'F10']] },
    ],
  },
  {
    id: 'groupPanels',
    entries: [
      { id: 'terminal', combos: [['mod', 'J']] },
      { id: 'browser', combos: [['mod', 'shift', 'B']] },
      // The View menu hides Mobile Emulator on Linux (electron/main.js VIEW_ITEMS).
      { id: 'mobileEmulator', combos: [['mod', 'shift', 'I']], platforms: ['mac', 'windows'] },
      { id: 'gitChanges', combos: [['mod', 'shift', 'G']] },
      { id: 'chatHud', combos: [['mod', 'shift', 'H']], requiresChatHud: true },
    ],
  },
  {
    id: 'groupWorkbench',
    entries: [
      {
        id: 'switchWorkbenchTab',
        combos: Array.from({ length: 9 }, (_, index) => ['mod', String(index + 1)] as const),
      },
      { id: 'closeWindow', combos: [['mod', 'W']] },
    ],
  },
  {
    id: 'groupComposer',
    entries: [
      { id: 'send', combos: [['enter']] },
      { id: 'newLine', combos: [['shift', 'enter']] },
      { id: 'slashCommands', combos: [['/']] },
      { id: 'mentionFile', combos: [['@']] },
      { id: 'menuNavigate', combos: [['up'], ['down']] },
      { id: 'menuAccept', combos: [['tab'], ['enter']] },
      { id: 'menuDismiss', combos: [['esc']] },
    ],
  },
  {
    id: 'groupDictation',
    entries: [
      { id: 'dictationSend', combos: [['enter']] },
      { id: 'dictationReview', combos: [['shift', 'enter']] },
      { id: 'dictationCancel', combos: [['esc']] },
    ],
  },
  {
    id: 'groupSelectionReply',
    entries: [
      { id: 'replySend', combos: [['enter']] },
      { id: 'replyStage', combos: [['mod', 'enter']] },
      { id: 'replyDismiss', combos: [['esc']] },
    ],
  },
  {
    id: 'groupFind',
    entries: [
      { id: 'findOpen', combos: [['mod', 'F']] },
      { id: 'findNext', combos: [['enter'], ['mod', 'G']] },
      { id: 'findPrevious', combos: [['shift', 'enter'], ['mod', 'shift', 'G']] },
      { id: 'findClose', combos: [['esc']] },
    ],
  },
  {
    id: 'groupSearchPalette',
    entries: [
      { id: 'paletteNavigate', combos: [['up'], ['down']] },
      { id: 'paletteOpen', combos: [['enter']] },
      { id: 'paletteClose', combos: [['esc']] },
    ],
  },
  {
    id: 'groupOther',
    entries: [
      // ctrl stays literal on macOS: it sends ETX, it is not the Cmd modifier.
      { id: 'terminalInterrupt', combos: [['ctrl', 'C']] },
      { id: 'fileViewerFind', combos: [['mod', 'F']] },
      { id: 'fileViewerClose', combos: [['esc']] },
      { id: 'councilRun', combos: [['mod', 'enter']] },
      { id: 'feedbackSend', combos: [['mod', 'enter']] },
    ],
  },
  {
    // Electron role defaults for the menus declared in buildAppMenu.
    id: 'groupEditing',
    entries: [
      { id: 'undo', combos: [['mod', 'Z']] },
      { id: 'redo', combos: [['mod', 'shift', 'Z']], platformCombos: { windows: [['ctrl', 'Y']] } },
      { id: 'cut', combos: [['mod', 'X']] },
      { id: 'copy', combos: [['mod', 'C']] },
      { id: 'paste', combos: [['mod', 'V']] },
      { id: 'pasteAndMatchStyle', combos: [['mod', 'alt', 'shift', 'V']], platforms: ['mac'] },
      { id: 'selectAll', combos: [['mod', 'A']] },
    ],
  },
  {
    id: 'groupWindow',
    entries: [
      { id: 'minimize', combos: [['mod', 'M']] },
      { id: 'fullScreen', combos: [['F11']], platformCombos: { mac: [['ctrl', 'mod', 'F']] } },
      // Windows omits this: Ctrl+Shift+I there is the Mobile Emulator accelerator.
      { id: 'devTools', combos: [['ctrl', 'shift', 'I']], platformCombos: { mac: [['mod', 'alt', 'I']] }, platforms: ['mac', 'linux'] },
      { id: 'hideApp', combos: [['mod', 'H']], platforms: ['mac'] },
      { id: 'hideOthers', combos: [['mod', 'alt', 'H']], platforms: ['mac'] },
      { id: 'quit', combos: [['mod', 'Q']], platforms: ['mac'] },
    ],
  },
];

const MAC_KEYS: Record<string, string> = {
  mod: '⌘', ctrl: '⌃', alt: '⌥', shift: '⇧', enter: '↩', esc: 'esc', tab: '⇥', up: '↑', down: '↓',
};
const PC_KEYS: Record<string, string> = {
  mod: 'Ctrl', ctrl: 'Ctrl', alt: 'Alt', shift: 'Shift', enter: 'Enter', esc: 'Esc', tab: 'Tab', up: '↑', down: '↓',
};

/** The key caps of one combo, in the viewer's OS notation. */
export function formatCombo(combo: ShortcutCombo, platform: ShortcutPlatform): string[] {
  const names = platform === 'mac' ? MAC_KEYS : PC_KEYS;
  return combo.map((key) => names[key] ?? key);
}

export function combosForPlatform(entry: ShortcutEntry, platform: ShortcutPlatform): readonly ShortcutCombo[] {
  return entry.platformCombos?.[platform] ?? entry.combos;
}

/** The catalog narrowed to what works here; empty groups are dropped. */
export function visibleShortcutGroups({ platform, chatHud }: ShortcutContext): ShortcutGroup[] {
  return SHORTCUT_GROUPS
    .map((group) => ({
      ...group,
      entries: group.entries.filter((entry) => (
        (!entry.platforms || entry.platforms.includes(platform))
        && (!entry.requiresChatHud || chatHud)
      )),
    }))
    .filter((group) => group.entries.length > 0);
}

export function detectShortcutPlatform(): ShortcutPlatform {
  const nav = navigator as Navigator & { userAgentData?: { platform?: string } };
  const platform = nav.userAgentData?.platform || nav.platform || nav.userAgent || '';
  if (/mac|iphone|ipad|ipod/i.test(platform)) return 'mac';
  return /win/i.test(platform) ? 'windows' : 'linux';
}
