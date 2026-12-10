import type { EngineKind } from '@/lib/engines/types';
import { setSessionDisplayName } from '@/lib/display-names';
import { renameCodexSession } from '@/lib/engines/codex';
import { renameMetaSession } from '@/lib/engines/meta';
import { appendClaudeSessionTitle } from '@/lib/sessions';
import { setSessionForkUserRenamed } from '@/lib/session-fork/target-store';
export { SESSION_RENAME_CAN_RESET, SESSION_RENAME_USES_DISPLAY_STORE } from '@/lib/session-rename-capabilities';

export interface SessionRenameInput {
  provider: EngineKind;
  slug: string;
  sessionId: string;
  name: string | null;
}

export type SessionRenameStrategy = (input: SessionRenameInput) => void | Promise<void>;

export const SESSION_RENAME_STRATEGIES: Record<EngineKind, SessionRenameStrategy> = {
  claude: ({ slug, sessionId, name }) => appendClaudeSessionTitle(slug, sessionId, name || ''),
  codex: ({ slug, sessionId, name }) => {
    if (!name) throw Object.assign(new Error('Codex sessions cannot be reset to the generated title.'), { status: 400 });
    return renameCodexSession(slug, sessionId, name);
  },
  meta: ({ slug, sessionId, name }) => {
    if (!name) throw Object.assign(new Error('Meta sessions cannot be reset to the generated title.'), { status: 400 });
    return renameMetaSession(slug, sessionId, name);
  },
  local: ({ provider, slug, sessionId, name }) => { setSessionDisplayName(provider, slug, sessionId, name || ''); },
  antigravity: ({ provider, slug, sessionId, name }) => { setSessionDisplayName(provider, slug, sessionId, name || ''); },
  grok: ({ provider, slug, sessionId, name }) => { setSessionDisplayName(provider, slug, sessionId, name || ''); },
  kimi: ({ provider, slug, sessionId, name }) => { setSessionDisplayName(provider, slug, sessionId, name || ''); },
};

export async function renameSession(input: SessionRenameInput): Promise<void> {
  await SESSION_RENAME_STRATEGIES[input.provider](input);
  setSessionForkUserRenamed({
    provider: input.provider,
    sessionId: input.sessionId,
    userRenamed: !!input.name,
  });
}
