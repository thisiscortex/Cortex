import { readAppInstallState } from './appstore/state';
import { REA_APP_ID } from './rea';

export function reaInstalled(): boolean {
  return readAppInstallState(REA_APP_ID).status === 'installed';
}
