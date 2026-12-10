export { dedupeRoots } from './dedupe';
export { defaultDedupeRoots, dedupeSharedLibsQuietly, runSharedLibsMaintenance } from './maintenance';
export { sharedLibsEnvironment } from './environment';
export { dataDir, sharedLibsRoot, sharedLibsStoreDir, sharedUvCacheDir, sharedLibsLockFile } from './paths';
export type { DedupeOptions, DedupeResult, DedupeRoot, DedupePlanItem, DedupeSkip } from './types';
