// Pre-approval checks for Cortex Browser script injection, so a request the
// browser would refuse never reaches the user's Allow/Deny card. The Electron
// owner (electron/internal-browser-injection.js) re-checks both authoritatively;
// scripts/verify-internal-browser-injection.ts keeps the two in agreement.

const HOST = /^(\*\.)?[a-z0-9-]+(\.[a-z0-9-]+)*(:\d{1,5})?$/i;

/** Returns a refusal reason, or null when the URL pattern is acceptable. */
export function injectionUrlPatternProblem(value: string): string | null {
  const pattern = value.trim();
  const match = /^(\*|https?):\/\/([^/]+)(\/.*)?$/.exec(pattern);
  if (!match) return 'urlPattern must look like https://example.com/* or *://*.example.com/path/*';
  const host = match[2];
  if (!HOST.test(host)) return 'urlPattern host must name a site (a leading *. subdomain wildcard is allowed)';
  if (host.startsWith('*.') && !host.slice(2).replace(/:\d+$/, '').includes('.')) {
    return 'a *. wildcard must be followed by a site such as *.example.com';
  }
  return null;
}

const AsyncFunction = Object.getPrototypeOf(async function () {}).constructor as new (body: string) => unknown;

/** Returns a refusal reason, or null when `source` compiles as a standalone async function body. */
export function injectionScriptBodyProblem(source: string): string | null {
  try {
    // Compile only; the code never runs in the host.
    new AsyncFunction(source);
    return null;
  } catch (error) {
    return `source is not a valid async function body: ${error instanceof Error ? error.message : String(error)}`;
  }
}
