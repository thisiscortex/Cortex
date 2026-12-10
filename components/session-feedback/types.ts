import type { EngineKind } from '@/lib/engines/types';

/** The local session whose transcript a feedback report may include. */
export type SessionFeedbackTarget = {
  provider: EngineKind;
  slug: string;
  sessionId: string;
};
