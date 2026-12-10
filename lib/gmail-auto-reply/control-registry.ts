/**
 * The Gmail Auto-Reply runtime registers its control surface here, and the App
 * Store host bridge reads it, so the bridge never imports the runtime.
 *
 * An import edge (even a dynamic one) from the bridge into the runtime closes
 * a cycle — chatgpt-web-app → runtime-manager → host-bridge → Gmail runtime →
 * classifier → agent-models → chatgpt-web-app — and Turbopack then compiled
 * `lib/chatgpt-web-app/index.ts` as a synchronous module over an async one,
 * so every Codex model listing failed with "o is not a function". This file
 * imports nothing to keep it off every graph.
 *
 * The slot lives on globalThis because instrumentation and route bundles load
 * their own module instances in one server process.
 */
export type GmailAutoReplyControl = {
  status(): Promise<unknown>;
  control(action: string, input: { rules?: unknown; provider?: unknown; source?: unknown; threadId?: unknown; messageId?: unknown }): Promise<unknown>;
  threads(input: { threadId?: unknown; limit?: unknown }): Promise<unknown>;
};

const KEY = Symbol.for('cortex.gmailAutoReply.control');
const slot = globalThis as typeof globalThis & { [KEY]?: GmailAutoReplyControl };

export function registerGmailAutoReplyControl(control: GmailAutoReplyControl): void {
  slot[KEY] = control;
}

export function gmailAutoReplyControl(): GmailAutoReplyControl | null {
  return slot[KEY] ?? null;
}
