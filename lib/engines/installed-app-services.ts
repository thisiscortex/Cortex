import type { Engine } from './types';
import { InterruptError } from '../interrupt-registry';
const wrapped = new WeakMap<Engine, Engine>();
export async function waitForInstalledAppServices(work: Promise<void>, signal?: AbortSignal): Promise<void> {
  if (signal?.aborted) throw new InterruptError();
  if (!signal) return work;
  let abort: () => void = () => {};
  try {
    await Promise.race([work, new Promise<never>((_resolve, reject) => {
      abort = () => reject(new InterruptError());
      signal.addEventListener('abort', abort, { once: true });
    })]);
  } finally { signal.removeEventListener('abort', abort); }
}
/** Preserve engine identity and all methods, adding only app service readiness
 * to runTurn. Structured app inference uses the separate tool-disabled adapters
 * and never enters this path, so it cannot recursively prepare/call app MCPs.
 */
export function withInstalledAppServices(engine: Engine): Engine {
  const existing = wrapped.get(engine);
  if (existing) return existing;
  const result: Engine = {
    ...engine,
    async runTurn(input) {
      if (input.signal?.aborted) throw new InterruptError();
      const { prepareInstalledAppMcpServices } = await import('../appstore/mcp-services');
      await waitForInstalledAppServices(prepareInstalledAppMcpServices(input.appMcps), input.signal);
      if (input.signal?.aborted) throw new InterruptError();
      return engine.runTurn(input);
    },
  };
  wrapped.set(engine, result);
  return result;
}
