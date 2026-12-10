import crypto from 'node:crypto';
import type { InstalledAppRecord } from '../types';

/** Bump when the icon is drawn differently, so built apps are built again. */
const APP_ICON_VERSION = 2;

export type AppIdentity = Pick<InstalledAppRecord, 'title' | 'icon'>;

/** Everything of an app that is baked into its native bundle besides the source.
 *  A bundle built for another name or icon is stale even when the source is not. */
export function appIdentityHash({ title, icon }: AppIdentity): string {
  return crypto.createHash('sha256')
    .update(JSON.stringify([APP_ICON_VERSION, title, icon.background, icon.accent, icon.glyph, icon.symbol]))
    .digest('hex');
}
