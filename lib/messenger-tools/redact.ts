/**
 * The worker prints the pairing QR into its log as block characters (and
 * Telegram prints its login link). Both are live login credentials, so they never
 * reach the agent: drop the block rows and mask the link.
 */
export function redactLoginSecrets(text: string): string {
  const out: string[] = [];
  let hiding = false;
  for (const line of text.split('\n')) {
    const visible = line.replace(/\s/g, '');
    const blocks = visible.replace(/[^█▀▄▌▐░▒▓]/g, '').length;
    if (visible.length >= 8 && blocks / visible.length >= 0.6) {
      if (!hiding) out.push('[login QR code hidden]');
      hiding = true;
      continue;
    }
    hiding = false;
    out.push(line.replace(/tg:\/\/login\?token=[^\s"')]+/gi, 'tg://login?token=[hidden]'));
  }
  return out.join('\n');
}
