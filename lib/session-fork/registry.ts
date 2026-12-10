import { createSessionForkCapabilityRecord } from './types';

/** Portable v1 baseline; native modes stay disabled until provider certificates exist. */
export const SESSION_FORK_CAPABILITIES = createSessionForkCapabilityRecord({
  claude: { sourceSnapshot: 'available', portableTarget: 'available', native: 'disabled', reason: 'Portable snapshot/target; native mode is not qualified.' },
  codex: { sourceSnapshot: 'available', portableTarget: 'available', native: 'disabled', reason: 'Portable snapshot/target; native mode is not qualified.' },
  meta: { sourceSnapshot: 'available', portableTarget: 'available', native: 'disabled', reason: 'Portable isolated-harness snapshot/target.' },
  local: { sourceSnapshot: 'available', portableTarget: 'available', native: 'disabled', reason: 'Portable isolated-harness snapshot/target.' },
  antigravity: { sourceSnapshot: 'available', portableTarget: 'available', native: 'disabled', reason: 'Portable source/target; imported source rows remain read-only parents.' },
  grok: { sourceSnapshot: 'available', portableTarget: 'available', native: 'disabled', reason: 'Portable source/target.' },
  kimi: { sourceSnapshot: 'available', portableTarget: 'available', native: 'disabled', reason: 'Portable source/target.' },
});
