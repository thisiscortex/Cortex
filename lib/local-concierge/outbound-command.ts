/**
 * The Call button's brief: only "call", in the user's language so the call
 * follows it. What to talk about comes from the saved outgoing-call behaviour.
 */
const COMMANDS: Record<string, string> = { en: 'call', vi: 'gọi', fr: 'appelle' };

export function outboundCallCommand(locale: string): string {
  return COMMANDS[locale] ?? 'call';
}
