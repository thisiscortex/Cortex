// Mini app release records live beside the compiled-in Builder targets in
// Builder's state, under ids that start with this prefix. Kept in its own
// dependency-free module so cloud-build.ts can recognise them without importing
// the packager.

export const MINI_APP_TARGET_PREFIX = 'miniapp-';

export function isMiniAppTargetId(id: string): boolean {
  return /^miniapp-[a-z0-9-]{1,60}$/.test(id);
}
