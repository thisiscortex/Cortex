/** The Call button's brief, worded in the user's language so the call follows it. */
const COMMANDS: Record<string, (purpose: string) => string> = {
  en: (purpose) => `call${purpose && ` and ask ${purpose}`}`,
  vi: (purpose) => `gọi${purpose && ` và hỏi ${purpose}`}`,
  fr: (purpose) => `appelle${purpose && ` et demande ${purpose}`}`,
};

export function outboundCallCommand(locale: string, purpose: string): string {
  return (COMMANDS[locale] ?? COMMANDS.en!)(purpose.trim().replace(/\s+/g, ' '));
}
