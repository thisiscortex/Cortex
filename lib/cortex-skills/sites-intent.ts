/** Only explicit invocations load the hosting guide eagerly; URLs and mentions do not. */
export function invokesSitesHosting(message: string): boolean {
  const text = message.replace(/```[\s\S]*?```|~~~[\s\S]*?~~~/g, '');
  return /^\s*\/(?:sites-hosting|site-hosting)(?=\s|$)/i.test(text)
    || /^(?:\s*)(?:(?:please)\s+)?(?:use|using|invoke|apply)\s+(?:the\s+)?(?:sites?:sites-hosting|sites?-hosting|sites?\s+hosting)(?=\s|$)/im.test(text);
}
