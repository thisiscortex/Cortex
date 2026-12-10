import type { ForkSessionSource, PreparedForkDraft } from '../session-fork/ForkSessionDialog';
import { prepareForkDraft } from '../session-fork/prepareForkDraft';
import type { PreparedContinuation } from '../session-continue/ContinueSessionDialog';
import { prepareContinuation } from '../session-continue/prepareContinuation';
import type { SessionHandoffEvent } from '../session-workspace/sessionHandoff';

export async function prepareSessionHandoff(source: ForkSessionSource, event: SessionHandoffEvent): Promise<
  | { mode: 'fork'; draft: PreparedForkDraft }
  | { mode: 'continue'; draft: PreparedContinuation }
> {
  if (event.mode === 'continue') {
    const draft = await prepareContinuation(source, event.targetProvider);
    return { mode: 'continue', draft: { ...draft, handoffPrompt: event.prompt, handoffAutoStart: event.autoStart } };
  }
  for (let attempt = 0; attempt < 4; attempt += 1) {
    try {
      const draft = await prepareForkDraft({ source, targetProvider: event.targetProvider });
      return { mode: 'fork', draft: { ...draft, handoffPrompt: event.prompt, handoffAutoStart: event.autoStart } };
    } catch (error) {
      if ((error as { code?: string })?.code !== 'fork_source_active' || attempt === 3) throw error;
      await new Promise((resolve) => setTimeout(resolve, 500));
    }
  }
  throw new Error('Could not prepare the handoff fork.');
}
