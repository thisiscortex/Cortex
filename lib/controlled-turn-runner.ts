import type {
  RunTurnControlCallbacks,
  RunTurnResult,
  SteeringInput,
} from './engines/types';
import type { ActiveTurnControlHandle } from './turn-control-registry';
import { InterruptError, isSteerInterruptError, isStopInterruptError } from './interrupt-registry';

export async function runControlledTurn({
  control,
  initialPrompt,
  getSessionId,
  setSessionId,
  run,
}: {
  control: ActiveTurnControlHandle;
  initialPrompt: string;
  getSessionId: () => string | undefined;
  setSessionId: (sessionId: string) => void;
  run: (input: {
    prompt: string;
    sessionId?: string;
    signal: AbortSignal;
    control: RunTurnControlCallbacks;
  }) => Promise<RunTurnResult>;
}): Promise<RunTurnResult> {
  let prompt = initialPrompt;
  let applying: SteeringInput | null = control.takePendingSteer();
  if (applying) prompt = applying.message;

  for (;;) {
    if (control.isStopRequested()) throw new InterruptError('stop');

    const controller = new AbortController();
    const sessionId = getSessionId();
    control.beginRun(controller, sessionId);
    if (applying) control.markSteerApplied(applying);
    applying = null;

    const callbacks: RunTurnControlCallbacks = {
      onSessionIdentified(nextSessionId) {
        setSessionId(nextSessionId);
        control.markSessionIdentified(nextSessionId);
      },
      onSessionResumable(nextSessionId) {
        setSessionId(nextSessionId);
        control.markSessionResumable(nextSessionId);
      },
      onNativeSteerReady(target) {
        control.installNativeSteer(target);
      },
      onNativeSteerClosed(target) {
        control.clearNativeSteer(target);
      },
      onToolsInFlight(count) {
        control.setToolsInFlight(count);
      },
    };

    try {
      const result = await run({ prompt, sessionId, signal: controller.signal, control: callbacks });
      setSessionId(result.sessionId);
      control.markSessionIdentified(result.sessionId);
      control.markSessionResumable(result.sessionId);
      control.endRun(controller);

      const pending = control.takePendingSteer();
      if (!pending) return result;
      applying = pending;
      prompt = pending.message;
    } catch (error) {
      control.endRun(controller);
      if (control.isStopRequested()) throw new InterruptError('stop');
      if (isStopInterruptError(error)) throw error;
      if (!isSteerInterruptError(error)) throw error;

      const pending = control.takePendingSteer((error as InterruptError).clientMessageId);
      if (!pending) throw new Error('The steering message was lost while redirecting the provider turn.');
      if (!getSessionId()) throw new Error('The provider was interrupted before its session could be resumed.');
      applying = pending;
      prompt = pending.message;
    }
  }
}
