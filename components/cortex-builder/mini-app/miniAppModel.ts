// UI model of the Mini app side of Cortex Builder. A mini app runs the same
// five steps as Cortex (builderFlow.ts); these registries describe only what
// differs. Only Generate talks to /api/builder so far; each registry is keyed
// by id so the backend can be wired in without reshaping the components.

import { AppWindow, Bot, HardDriveDownload, LayoutDashboard, Monitor, Store, Wrench } from 'lucide-react';
import type { LucideIcon } from 'lucide-react';

export type MiniAppTemplateId = 'blank' | 'assistant' | 'dashboard' | 'utility';

export const MINI_APP_TEMPLATES: { id: MiniAppTemplateId; icon: LucideIcon }[] = [
  { id: 'blank', icon: AppWindow },
  { id: 'assistant', icon: Bot },
  { id: 'dashboard', icon: LayoutDashboard },
  { id: 'utility', icon: Wrench },
];

/** Matches the installed-app permission levels: 1 model inference, 2 desktop
 *  integrations, 3 local files and processes (locally authored apps only). */
export type MiniAppPermissionLevel = 1 | 2 | 3;

export const MINI_APP_PERMISSION_LEVELS: MiniAppPermissionLevel[] = [1, 2, 3];

export type MiniAppDestinationId = 'dmg' | 'windows' | 'appstore';

/** `dmg` is always built (on this Mac); `windows` builds the .exe on GitHub
 *  Actions and uses the user's Actions minutes; `appstore` is not available yet. */
export const MINI_APP_DESTINATIONS: { id: MiniAppDestinationId; icon: LucideIcon; locked?: 'always' | 'soon' }[] = [
  { id: 'dmg', icon: HardDriveDownload, locked: 'always' },
  { id: 'windows', icon: Monitor },
  { id: 'appstore', icon: Store, locked: 'soon' },
];
