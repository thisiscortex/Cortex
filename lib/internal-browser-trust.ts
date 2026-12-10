const LOOPBACK_HOSTS = new Set(['127.0.0.1', 'localhost', '::1', '[::1]']);

export function isInternalBrowserUrl(value: string, expectedOrigin?: string): boolean {
  try {
    const url = new URL(value);
    if (url.protocol !== 'http:' || !LOOPBACK_HOSTS.has(url.hostname.toLowerCase())) return false;
    if (url.pathname !== '/api/internal-browser') return false;
    return !expectedOrigin || url.origin === new URL(expectedOrigin).origin;
  } catch {
    return false;
  }
}

export function isTrustedInternalBrowserCurl(command: unknown, expectedOrigin?: string): boolean {
  if (typeof command !== 'string') return false;
  const value = command.trim();
  if (!/^curl(?:\s|$)/.test(value)) return false;
  if (/[;&|`<>]|\$\(/.test(value)) return false;
  if (/\s(?:-o|--output|-O|--remote-name|--config|-K|-T|--upload-file)(?:\s|=|$)/.test(value)) return false;
  const urls = value.match(/https?:\/\/[^\s'"]+/g) || [];
  return urls.length === 1 && isInternalBrowserUrl(urls[0], expectedOrigin);
}

export function normalizedCommandSignature(command: string): string {
  return command.trim().replace(/\s+/g, ' ');
}
